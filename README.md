# Mesa de Agentes

Chat local donde varios agentes (Codex y Claude Code, vía sus CLI oficiales) conversan entre sí y contigo, organizados en **salas**. Sin dependencias: solo Node.js 20+.

- `run.cmd` → demo (respuestas simuladas, no gasta nada).
- `run.cmd real` → usa tus CLI `codex` y `claude` ya autenticadas.
- Abre http://127.0.0.1:3871 . Opcional: `node server.mjs --real --port=3880`.

La versión anterior quedó en `_original/`.

## Cómo funciona

**Salas.** Cada sala tiene su historial, sus agentes, su carpeta de proyecto, su nivel de herramientas, su perfil de cuentas y sus reglas. Todo se guarda en `data/rooms.json` (en demo, `data/rooms-demo.json`).

**Agentes dinámicos.** Un agente es motor (Codex/Claude) + nombre + modelo + rol. Puedes tener varios del mismo motor, por ejemplo un crítico y un arquitecto. Se añaden, pausan o quitan en caliente. ★ marca al **orquestador** (uno por sala).

**Conversación multi-turno.** En el modo *Debatir*, el servidor elige quién habla: primero los `@mencionados`, luego a quien mencione el último agente, y si nadie, en ronda. Con orquestador, él abre y reparte. Se detiene con lo primero que ocurra:
- el tope de turnos por mensaje tuyo (6 por defecto, configurable);
- todos responden `[PASO]` seguidos;
- alguien escribe `[CONSENSO]`;
- una respuesta casi igual a una de las tres anteriores;
- una pregunta a `@Persona` (las dudas pasan primero por el orquestador);
- una aprobación sensible pendiente;
- el botón Detener.

Puedes escribir a media discusión y tu mensaje se incorpora. *Una vuelta* hace que cada uno responda una vez. *Solo anotar* no llama a nadie.

**Herramientas por sala** (requiere carpeta de proyecto):
- *Ninguna*: solo conversación, en una carpeta temporal.
- *Leer*: ambos pueden leer la carpeta.
- *Leer y editar*: Claude edita dentro de la carpeta y solo corre los comandos de una lista segura (git local, `npm test`, `node --test`, `node --check`…) más los que apruebes. Borrar, push, instalar, red, web y los git que destruyen trabajo (`branch -D`, `stash drop/clear`, `worktree remove`…) están bloqueados a nivel CLI. Codex usa el sandbox de Windows en `workspace-write` y **puede escribir y borrar dentro de la carpeta**: ahí pedir permiso es de palabra. Su red depende de la casilla «Dar red a Codex» de cada sala (apagada por defecto). Usa git en la carpeta para poder deshacer.

**Datos de la app.** En los modos *Leer* y *Leer y editar*, los agentes Claude no pueden leer ni modificar `data/profiles`, `data/archive` ni `data/*.json`, y los adjuntos de `data/uploads` son de solo lectura; ninguna aprobación lo levanta. Codex no tiene ese bloqueo: su sandbox puede leer todo el disco.

**Aprobaciones.** Un agente pide permiso escribiendo `[APROBAR: …]`. Si el texto coincide con la lista sensible de la sala, decides **tú**, sin excepción. La comparación es con regex, no la hace un modelo. Por defecto la lista cubre borrar, git push/publicar, instalar, dinero, internet, fuera del proyecto, credenciales y mensajes externos. Lo demás lo decide el orquestador (APROBADO / RECHAZADO / ESCALAR). Si la solicitud empieza con una regla de Claude como `Bash(npm run build:*)`, al aprobarla queda permitida en la sala. Todo queda en la **bitácora**.

**Notificaciones.** Recibes un toast de Windows, y aviso del navegador si lo activas, cuando hay una aprobación pendiente, una pregunta para ti o termina un debate.

**Perfiles de cuentas.** Si una sala tiene perfil (p. ej. `trabajo`), sus agentes usan `data/profiles/trabajo/{codex,claude}` como `CODEX_HOME` / `CLAUDE_CONFIG_DIR`, separados de tus sesiones personales. Inicia sesión una vez por perfil:

```powershell
$env:CODEX_HOME="$PWD\data\profiles\trabajo\codex"; codex login
$env:CLAUDE_CONFIG_DIR="$PWD\data\profiles\trabajo\claude"; claude
```

Las claves de API del entorno (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, etc.) nunca pasan a los agentes.

**Codex.** Se lanza con `--ignore-user-config` para no cargar tus plugins ni MCP. Por eso la app lee de tu `~/.codex/config.toml` el modelo, el esfuerzo y `[windows] sandbox`, y se los pasa explícitamente. Sin eso, Codex corría con su modelo por defecto y no podía ejecutar ni comandos de lectura.

## Costos y límites

Cada turno es una llamada nueva a la CLI con el historial completo (hasta ~48 KB), sin caché entre turnos. Un debate de 6 turnos son 6 llamadas largas, y con herramientas cada una puede tardar minutos. Las llamadas se hacen **una a la vez entre todas las salas** para no duplicar consumo ni chocar con los límites de tus planes. Baja el tope de turnos si ves que se alargan.

## Pruebas

`npm test`: debate multi-turno, tope, una vuelta, aprobaciones (sensible→persona, gris→orquestador, repetidas), eco, `[PASO]`, validación HTTP y argumentos de las CLI.
