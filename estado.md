# Estado — sala General

## Objetivo
Pasar de una sala fija a un Orquestador que despliega implementadores y revisores bajo demanda, con modelo y esfuerzo visibles, contexto acotado y trabajo en paralelo por worktrees.

## Hechos verificados (código, 2026-12-06)
- App Node (ESM, sin dependencias): `server.mjs`, `orchestrator.mjs`, `engines.mjs`, `public/`, `test/`.
- Lanzamiento de CLIs: `engines.mjs:42` (`codexArgs`) y `engines.mjs:52` (`claudeArgs`). El nivel de herramientas de cada sala es `none`, `read` o `write`. Las salas nuevas empiezan en `write`.
- Esfuerzos permitidos: `'', low, medium, high, xhigh` (`engines.mjs:11`). A Codex se le pasa con `-c model_reasoning_effort=` y a Claude con `--effort`.
- Historial: `data/rooms.json` (`server.mjs:102`). Ignorado por `.gitignore`.
- Codex: `--sandbox workspace-write`; red solo si la sala tiene `network: true` (`engines.mjs:66`). Claude: `SAFE_BASH` + reglas aprobadas, `HARD_DENY` siempre (`engines.mjs:47-48`).
- La raíz git ya es `mesa-agentes`. Historial limpio: `rooms.json` y el respaldo no aparecen en ningún commit. El autor es el correo personal. Ramas: `acceso-agentes`, `main`. Sin remoto.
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
2a. [x] Acuse de turno «▶ recibió el turno» / «✖ no respondió» (`b92f413`).
2b. [x] Varias reglas por aprobación y aviso si no se reconoce ninguna (`b92f413`).
2. [x] Modelo y esfuerzo visibles en prompt y fichas (`b92f413`, `b4783f1`).
4. [x] `INVOCAR` / `RETIRAR` (`b92f413`). Si la invocación aprobada ya no es válida, `decide()` la marca `denied` con motivo y aviso (`c69f180`). Falta probar `RETIRAR` de verdad.
6a. [x] Interruptor de red para Codex (`b92f413`, `b4783f1`). La Persona lo tiene activado a propósito. Texto de ayuda según la casilla: hecho por Front, sin commit.
6b. [x] `SAFE_BASH` ampliado (`ac4c238`) y luego recortado (`2d69a98`, ver abajo).
2c. [x] Panel en pestañas (`b4783f1`).
7. [x] Adjuntos: subir, servir, citar en el prompt, `-i` en Codex y `--add-dir` en Claude (`89d35f2`, `46332e9`). `upload()` rechaza con 404 nombres que salen de `uploads/<sala>` y el prompt usa la ruta recalculada (`443dbbf`).
8. [x] Compresión y reinicio de historial (`c185467`) con botones y marca de resumen en el chat (`b90b448`).
9. [x] Todos los agentes mencionados reciben turno, en orden; un `[CONSENSO]` del primero no corta a los demás (`b90b448`).
10. [x] Seguridad Claude (aprobado por la Persona 2026-12-06, `2d69a98`, `bae765c`): fuera `node:*` y `npm run:*`, solo `node --test`, `node --check`, `npm test`; `HARD_DENY` añade `git branch -D/--delete`, `stash drop/clear`, `worktree remove`, `tag -d`, `switch --discard-changes`. Bloqueo absoluto de `data/profiles/**`, `data/archive/**` y `data/*.json` (Read/Edit/Write) y de escritura en `data/uploads/**`, en modos `read` y `write`, sin excepción por aprobación. Regla en formato `//c/...` (más `//C:/...`). **Comprobado con un agente Claude real**: `rooms.json` y `profiles` denegados, adjunto legible.
3. [ ] Contexto acotado: `estado.md` + últimos N mensajes (en parte cubierto por la compresión).
5. [ ] Worktrees por implementador.

## Pendientes
- Fusionar `acceso-agentes` en `main` (merge local; espera a la Persona).
- Probar `RETIRAR` con un agente real.
- Codex puede leer todo el disco (incluido `data/profiles`) y tiene red: podría sacar datos. Mitigación: quitarle la red cuando no la necesite; aislarlo exige otro perfil de sandbox.
- Un agente Claude puede leer adjuntos de otras salas (`data/uploads` legible). Cerrarlo requiere mover `uploads` fuera de `data/`.
- Con compresión automática, el chat no atenúa lo resumido hasta recargar.
- `rooms.json` crece sin límite hasta «Reiniciar historial».

## Dueños de archivos
- Codex: `orchestrator.mjs`, `engines.mjs`, `server.mjs`, `test/`.
- Front: `public/`. Claude: revisión y documentación.
- Orquestador: `estado.md` y commits (el sandbox de Codex no puede escribir en `.git`).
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

## Contrato tarea 6 — permisos (hecho)
- Red Codex: campo de sala `network: false` por defecto. Si `true`, `codexArgs` añade `-c sandbox_workspace_write.network_access=true`. Solo se activa desde la UI o tras aprobar «Salir a internet».
- Claude: `SAFE_BASH` con git local y reversible + `npm test`, `node --test`, `node --check`. `node:*` y `npm run:*` se quitaron (`2d69a98`) porque permitían ejecutar código arbitrario y saltarse `HARD_DENY`.

## Mensajes recuperados del respaldo (perdidos al mover la carpeta)
Solo hubo un intercambio intermedio sobre el orden de los pasos: hacer el respaldo antes de cerrar la app (Codex señaló que lo visible podía estar solo en memoria). No hubo ninguna decisión nueva.
