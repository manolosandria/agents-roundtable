# language: es
Característica: Rediseño de la Mesa de agentes
  La interfaz cambia de aspecto y distribución sin perder funciones ni inventar datos.

  Escenario: Distribución principal
    Dado que hay una sala abierta
    Cuando cargo la aplicación
    Entonces veo la barra lateral, el chat, el panel de agentes y el centro de operaciones
    Y el centro de operaciones tiene Aprobaciones, Agentes, Sala y Bitácora

  Escenario: Fijar y desfijar una conversación
    Dado un chat en "Recientes"
    Cuando elijo "Fijar" en su menú
    Entonces aparece en "Fijados" y deja de estar en "Recientes"
    Y al elegir "Desfijar" regresa a "Recientes"

  Escenario: Organizar conversaciones en carpetas
    Dado una carpeta creada por mí
    Cuando arrastro un chat sobre ella o elijo "Mover a" en su menú
    Entonces el chat queda dentro de la carpeta
    Y al eliminar la carpeta el chat vuelve a "Recientes" sin borrarse

  Escenario: Archivar sin perder
    Cuando archivo un chat
    Entonces sale de la lista principal y queda en "Archivados"
    Y puedo desarchivarlo

  Escenario: La organización sobrevive a recargar
    Dado chats fijados, archivados y en carpetas
    Cuando recargo la página
    Entonces la organización se mantiene

  Escenario: Consumo por motor con datos reales
    Dado una sala con consumo registrado de agentes Codex y Claude
    Entonces cada panel muestra solo los tokens de sus agentes
    Y el restante se presenta como presupuesto compartido de la sala
    Y si no hay límites de cuenta informados se dice que no hay dato

  Escenario: Mensajes con Markdown seguro
    Cuando un agente responde con listas, código y enlaces
    Entonces se ven con formato
    Y el HTML incluido en el texto se muestra como texto, nunca se ejecuta

  Escenario: La mascota refleja el estado real
    Entonces está en reposo si no pasa nada
    Y escucha mientras escribo
    Y piensa o ejecuta mientras un agente trabaja
    Y pide atención si hay una aprobación pendiente
    Y se preocupa si el último turno falló
    Y celebra al terminar una tarea

  Escenario: Efectos visuales discretos
    Dado que prefiero movimiento reducido o apagué los efectos en Configuración
    Entonces no hay animación continua
    Y la aplicación funciona igual
    Y al ocultar la ventana las animaciones se pausan

  Escenario: Aprobar desde el centro de operaciones
    Dado una solicitud pendiente
    Cuando pulso "Aprobar" o "Rechazar" con una nota opcional
    Entonces se envía la decisión al servidor

  Escenario: Funciones previas conservadas
    Entonces puedo enviar mensajes en los tres modos, adjuntar, pegar, arrastrar y detener
    Y puedo añadir, pausar, editar, quitar agentes y nombrar orquestador
    Y puedo configurar la sala, comprimir, reiniciar y borrar el historial

  Escenario: Archivos estáticos sin escapar de la carpeta pública
    Cuando el navegador pide un módulo, estilo o fuente de "public"
    Entonces se sirve con su tipo
    Y cualquier ruta con "..", otra extensión o fuera de "public" responde 404
