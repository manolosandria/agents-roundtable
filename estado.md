# Estado — sala General

## Objetivo
Pasar de una sala fija a un Orquestador que despliega implementadores y revisores bajo demanda, con modelo y esfuerzo visibles, contexto acotado y trabajo en paralelo por worktrees.

## Hechos verificados (código, 2026-12-06)
- App Node (ESM, sin dependencias): `server.mjs`, `orchestrator.mjs`, `engines.mjs`, `public/`, `test/`.
- Lanzamiento de CLIs: `engines.mjs:42` (`codexArgs`) y `engines.mjs:52` (`claudeArgs`). El nivel de herramientas de cada sala es `none`, `read` o `write`. Las salas nuevas empiezan en `write`.
- Esfuerzos permitidos: `'', low, medium, high, xhigh` (`engines.mjs:11`). A Codex se le pasa con `-c model_reasoning_effort=` y a Claude con `--effort`.
- Historial: `data/rooms.json` (`server.mjs:102`). **Está versionado en git**, así que cada conversación ensucia el repo.
- La raíz git es la carpeta padre `Mesa-de-Agentes`, no `mesa-agentes`.
- El código no contiene rutas a `Downloads`.

## Decisiones tomadas
- Invocación en una línea: `INVOCAR rol=… cli=… modelo=… esfuerzo=… tarea="…"` y `RETIRAR rol=…`. Solo la acepta la app si la escribe el Orquestador.
- Modelos en lista blanca. Sin roles duplicados salvo aprobación.
- Plantilla base, sin aprobación: Implementador = Codex `gpt-6.1-sol` medium; Revisor = Claude Sonnet 5.5.
- Requieren aprobación: agentes extra, subir modelo o esfuerzo, más de 3 agentes simultáneos.
- Revisión cruzada: quien revisa es de otra familia que quien implementa. Se alternan Codex y Claude (Opus o Sonnet).
- Contexto: la app envía `estado.md` más los últimos N mensajes, también al Orquestador. El historial completo se guarda aparte.
- Paralelo: un agente por worktree, contrato fijado por el Orquestador antes de repartir, archivos con dueño, tests a partir del contrato y merge a `main` aprobado por la Persona.

## Tareas
1. [ ] Sacar `data/rooms*.json` de git (`.gitignore` + `git rm --cached`). Requiere aprobación.
2. [ ] Mostrar modelo y esfuerzo de cada agente en la lista de participantes del prompt y en la UI.
3. [ ] Contexto acotado: `estado.md` + últimos N mensajes.
4. [ ] Parser de `INVOCAR` / `RETIRAR` con plantilla, lista blanca y reglas de aprobación.
5. [ ] Worktrees por implementador.

## Mensajes recuperados del respaldo (perdidos al mover la carpeta)
Solo hubo un intercambio intermedio sobre el orden de los pasos: hacer el respaldo antes de cerrar la app (Codex señaló que lo visible podía estar solo en memoria). No hubo ninguna decisión nueva.
