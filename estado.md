# Estado — sala General

## Objetivo
Pasar de una sala fija a un Orquestador que despliega implementadores y revisores bajo demanda, con modelo y esfuerzo visibles, contexto acotado y trabajo en paralelo por worktrees.

## Hechos verificados (código, 2026-12-06)
- App Node (ESM, sin dependencias): `server.mjs`, `orchestrator.mjs`, `engines.mjs`, `public/`, `test/`.
- Lanzamiento de CLIs: `engines.mjs:42` (`codexArgs`) y `engines.mjs:52` (`claudeArgs`). El nivel de herramientas de cada sala es `none`, `read` o `write`. Las salas nuevas empiezan en `write`.
- Esfuerzos permitidos: `'', low, medium, high, xhigh` (`engines.mjs:11`). A Codex se le pasa con `-c model_reasoning_effort=` y a Claude con `--effort`.
- Historial: `data/rooms.json` (`server.mjs:102`). Ignorado por `.gitignore`.
- Codex: `--sandbox workspace-write` sin red (`engines.mjs:46`). Claude: `SAFE_BASH` + reglas aprobadas, `HARD_DENY` siempre (`engines.mjs:40-41`).
- La raíz git ya es `mesa-agentes`. Historial limpio: `rooms.json` y el respaldo no aparecen en ningún commit. El autor es el correo personal. Ramas: `acceso-agentes`, `master`. Sin remoto.
- El código no contiene rutas a `Downloads`.

## Decisiones tomadas
- Invocación en una línea: `INVOCAR rol=… cli=… modelo=… esfuerzo=… tarea="…"` y `RETIRAR rol=…`. Solo la acepta la app si la escribe el Orquestador.
- Modelos en lista blanca. Sin roles duplicados salvo aprobación.
- Plantilla base, sin aprobación: Implementador = Codex `gpt-6.1-sol` medium; Revisor = Claude Sonnet 5.5.
- Requieren aprobación: agentes extra, subir modelo o esfuerzo, más de 3 agentes simultáneos.
- Revisión cruzada: quien revisa es de otra familia que quien implementa. Se alternan Codex y Claude (Opus o Sonnet).
- Contexto: la app envía `estado.md` más los últimos N mensajes, también al Orquestador. El historial completo se guarda aparte.
- Paralelo: un agente por worktree, contrato fijado por el Orquestador antes de repartir, archivos con dueño, tests a partir del contrato y merge a `main` aprobado por la Persona.

## Tareas (en orden)
1. [x] Sacar `data/rooms*.json` y el respaldo de git y del historial.
1b. [x] Renombrar `master` → `main` y quitar `_original/` de todo el historial (hecho por la Persona 2026-12-06).
2a. [ ] Acuse de recibo automático: cuando la app lanza a un agente, escribe en el chat «▶ Codex recibió el turno (HH:MM) — tarea: <1.ª línea del mensaje que lo mencionó>». Cuando termina sin responder, o con error o timeout, escribe «✖ Codex no respondió (motivo)». Lo hace la app, no el modelo, porque `exec`/`-p` solo devuelve texto al final del turno. — Codex
2b. [ ] `leadingRules`: varias reglas por aprobación + aviso si no se reconoce ninguna. Investigar la aprobación vacía «...» con «No hay orquestador activo». — Codex
2. [ ] Mostrar modelo y esfuerzo: prompt `desc()` en `orchestrator.mjs:394` (Codex) + fichas en `public/app.js` (Claude).
4. [ ] `INVOCAR` / `RETIRAR` (contrato abajo). — Codex, revisa Claude.
6a. [ ] Interruptor de red para Codex (aprobado por la Persona 2026-12-06). — Codex (back) + Claude (interruptor en UI)
6b. [x] Ampliar `SAFE_BASH` de Claude (aprobado 2026-12-06; hecho por el Orquestador en `engines.mjs:40-42` + test). Activo tras reiniciar la app. Además de lo previsto: `git merge`, `git tag`, `git rev-parse`, `git config --get`, `git rm --cached`.
2c. [ ] Panel lateral en pestañas (Aprobaciones, Agentes, Sala, Bitácora). — Front cuando exista; si no, Claude.
3. [ ] Contexto acotado: `estado.md` + últimos N mensajes.
5. [ ] Worktrees por implementador.

## Dueños de archivos
- Codex: `orchestrator.mjs`, `engines.mjs`, `server.mjs`, `test/`.
- Claude (mientras no exista Front): `public/`.
- Orquestador: `estado.md`.
- Contrato: cada agente en el JSON de la sala ya trae `engine`, `model` y `effort`; vacío = "por defecto". Si el back añade un campo nuevo, avisa en la mesa antes.
- Sin commits hasta que el Orquestador los pida; rama `acceso-agentes`.

## Contrato tarea 4 — INVOCAR / RETIRAR
- Sintaxis, una por línea, en un mensaje del Orquestador:
  `[INVOCAR nombre=Front rol="Implementador de interfaz, solo public/" cli=claude modelo=claude-sonnet-5-5 esfuerzo=medium]`
  `[RETIRAR nombre=Front]`
- Solo se procesa si el autor es el agente con `role === 'orchestrator'`. Se ignora en mensajes de humanos, de otros agentes y del sistema.
- Validación: `cli` ∈ `ENGINES`; `modelo` y `esfuerzo` en la lista blanca `CATALOG` (nueva, en `engines.mjs`): codex → `gpt-6.1-sol` [low, medium, high]; claude → `claude-sonnet-5-5`, `claude-opus-5-5` [low, medium, high]. `nombre` pasa `SAFE_TOKEN` y no choca con uno activo.
- Sin aprobación: plantilla base (Codex `gpt-6.1-sol` medium, Claude Sonnet 5.5 medium) y hasta 3 agentes activos sin contar Orquestador.
- Con aprobación (entra a la cola de aprobaciones existente): Opus, esfuerzo `high`, o pasar de 3 activos.
- `RETIRAR` pone `active: false` (no borra el agente ni sus mensajes).
- La app escribe un mensaje de sistema con el resultado: «Invocado Front (Claude, claude-sonnet-5-5, medium)» o el motivo del rechazo.
- Tests: autor no orquestador → ignorado; modelo fuera de catálogo → rechazado; Opus → aprobación pendiente; retirar → inactivo.

## Contrato tarea 6 — permisos (6a aprobada, 6b hecha)
- Red Codex: campo de sala `network: false` por defecto. Si `true`, `codexArgs` añade `-c sandbox_workspace_write.network_access=true`. Solo se activa desde la UI o tras aprobar «Salir a internet».
- Claude: añadir a `SAFE_BASH` comandos locales y reversibles: `git add`, `git commit`, `git branch`, `git switch`, `git worktree`, `git stash`, `node`, `npm run`. `HARD_DENY` (push, reset, clean, rm, install, curl…) no cambia.

## Mensajes recuperados del respaldo (perdidos al mover la carpeta)
Solo hubo un intercambio intermedio sobre el orden de los pasos: hacer el respaldo antes de cerrar la app (Codex señaló que lo visible podía estar solo en memoria). No hubo ninguna decisión nueva.
