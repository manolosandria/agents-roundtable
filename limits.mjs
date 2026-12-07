// Estado global separado del historial. La captura temporal se detiene a las 200 líneas.
import { readFile, writeFile, appendFile, rename, mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

export const blankLimits = () => ({
  codex: { primary: null, secondary: null, measuredAt: null, source: null },
  claude: { primary: null, secondary: null, status: null, measuredAt: null },
});

export class LimitsStore {
  constructor(file = null, debugFile = null, publish = () => {}) {
    Object.assign(this, { file, debugFile, publish });
    this.value = blankLimits();
    this.queue = Promise.resolve();
    this.debugCount = 0;
    this.debugShapes = new Set();
  }
  async load() {
    if (this.file) try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'));
      // Solo se restauran documentos con la estructura escrita por este almacén.
      if (saved?.codex && saved?.claude && 'primary' in saved.codex) {
        this.value.codex = saved.codex;
        if ('primary' in saved.claude && 'secondary' in saved.claude) this.value.claude = saved.claude;
        else {
          // Migrar la ventana del contrato anterior sin inventar la otra.
          const old = saved.claude;
          const slot = old.window === 'five_hour' ? 'primary' : old.window === 'seven_day' ? 'secondary' : null;
          if (slot) this.value.claude = { ...this.value.claude, [slot]: { usedPercent: old.usedPercent ?? null,
            windowMinutes: slot === 'primary' ? 300 : 10080, resetsAt: old.resetsAt ?? null,
            status: old.status ?? null, measuredAt: old.measuredAt ?? null },
            status: old.status ?? null, measuredAt: old.measuredAt ?? null };
        }
      }
    } catch (e) { if (e.code !== 'ENOENT') console.error('No pude leer los límites.'); }
    if (this.debugFile) try {
      if ((await stat(this.debugFile)).size > 3_000_000) this.debugCount = 200;
      else {
        const lines = (await readFile(this.debugFile, 'utf8')).split('\n').filter(Boolean);
        this.debugCount = lines.length;
        for (const line of lines) {
          try { this.debugShapes.add(JSON.stringify(this.debugShape(JSON.parse(line)))); } catch {}
        }
      }
    } catch (e) { if (e.code !== 'ENOENT') this.debugCount = 200; }
  }
  enqueue(work) {
    this.queue = this.queue.then(work).catch(() => console.error('No pude guardar la telemetría de límites.'));
  }
  update(engine, limits) {
    if (!['codex', 'claude'].includes(engine) || !limits) return;
    this.value[engine] = structuredClone({
      ...this.value[engine], ...limits,
      primary: limits.primary ?? this.value[engine].primary,
      secondary: limits.secondary ?? this.value[engine].secondary,
    });
    const snapshot = structuredClone(this.value);
    this.publish({ type: 'limits', limits: snapshot });
    if (this.file) this.enqueue(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(this.file + '.tmp', JSON.stringify(snapshot));
      await rename(this.file + '.tmp', this.file);
    });
  }
  debugShape(shape) {
    return { type: shape.type, ...(Array.isArray(shape.keys) ? { keys: [...new Set(shape.keys)].sort() } : {}) };
  }
  debug(shape) {
    if (!this.debugFile || !shape || this.debugCount >= 200) return;
    const signature = JSON.stringify(this.debugShape(shape));
    if (this.debugShapes.has(signature)) return;
    this.debugShapes.add(signature);
    this.debugCount++;
    // Lista explícita: nunca serializar el evento original.
    const line = signature + '\n';
    this.enqueue(async () => {
      await mkdir(dirname(this.debugFile), { recursive: true });
      await appendFile(this.debugFile, line);
    });
  }
  async flush() { await this.queue; }
}
