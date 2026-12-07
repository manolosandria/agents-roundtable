@echo off
rem Abre la calculadora en Edge como ventana propia (sin pestañas ni barra de direcciones).
rem Si Edge no está disponible, la abre con el navegador predeterminado.
set "PAGE=%~dp0index.html"
start "" msedge --app="file:///%PAGE:\=/%" --window-size=440,720 2>nul || start "" "%PAGE%"
