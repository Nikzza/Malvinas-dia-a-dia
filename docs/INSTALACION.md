# Instalacion de Mapa de Eventos

## Entrega al museo

El instalador completo para Windows x64 es `release/Mapa-Eventos-Setup-1.0.1.exe`.
Es un unico archivo que se puede copiar por pendrive. No es necesario copiar
`win-unpacked`, `.blockmap` ni `latest.yml`.

1. Copiar el instalador a la computadora Windows del museo.
2. Cerrar Mapa de Eventos si ya esta abierto.
3. Ejecutar el instalador y seguir el asistente en espanol.
4. Abrir Mapa de Eventos desde el escritorio o el menu Inicio.
5. Importar los perfiles necesarios desde sus archivos `.mape`.

Desde la version 1.0.1, el programa inicia en pantalla completa. Presionar F11
para salir de ese modo y acceder al boton de cierre de la ventana. F11 tambien
permite volver a pantalla completa. Escape conserva sus funciones en la interfaz.

La instalacion es para el usuario actual, sin requerir permisos de administrador.
La ubicacion predeterminada es `%LOCALAPPDATA%\Programs\Mapa de Eventos`.
No se necesita instalar Node.js, Git, npm ni un servidor de SQLite en el museo:
Electron, la interfaz, las fuentes, SQLite y sus dependencias van incluidos.
Los paquetes de idioma internos de Electron se limitan a espanol (`es`),
ingles de Estados Unidos (`en-US`) y portugues de Brasil (`pt-BR`). Esto no
traduce los textos propios de la aplicacion; el asistente sigue en espanol.
La pantalla con Android no ejecuta este instalador: se utiliza la computadora OPS
con Windows. El paquete es x64, no ARM.

El instalador no tiene firma digital de editor. Windows puede mostrar una
advertencia de editor desconocido o SmartScreen. Verificar su procedencia con
el equipo de desarrollo; no desactivar las protecciones del equipo.

## Datos y acceso a Internet

La instalacion nueva empieza sin perfiles personales. Los perfiles, imagenes,
videos y la base SQLite se guardan en `Documentos\MapaMalvinas_Data`, fuera de
la carpeta del programa. Los ajustes locales se mantienen en
`%APPDATA%\mapa-malvinas`.

El instalador funciona sin Internet y la interfaz tambien. El mapa satelital
requiere Internet para descargar zonas y niveles de zoom que no esten en cache.
La cache no garantiza funcionamiento offline del mapa. Conectarse y volver a
abrir la aplicacion permite solicitar las imagenes al proveedor, siempre que
el servicio este disponible y la red permita el acceso.

## Actualizaciones y respaldo

Las actualizaciones son manuales: se distribuye otro instalador completo con
una version superior. Ese mismo archivo sirve para instalar desde cero.

Al primer inicio de una version distinta, antes de ejecutar migraciones de la
base existente, la aplicacion exporta los perfiles y sus recursos a un archivo
`.mape` en `Documentos\BackupMapaEventos`. El nombre incluye versiones, fecha
y un identificador para no sobrescribir otras copias. Tambien se respalda una
base preexistente que todavia no tenga un registro de version.

Si no hay perfiles no se crea un respaldo vacio. Si falla el respaldo (por
ejemplo, falta un archivo multimedia o espacio en disco), el inicio se detiene
y muestra el error sin actualizar los datos. Se bloquea abrir datos registrados
con una version superior a la del programa. El respaldo se realiza al iniciar
la aplicacion nueva, no durante la copia de archivos del instalador.

Si Windows redirige Documentos a OneDrive, estas carpetas siguen esa ubicacion.
Mantener sus archivos disponibles localmente y suficiente espacio para las
copias. Los respaldos contienen los recursos completos y pueden ser grandes.
Conviene conservar tambien una copia externa antes de una actualizacion.

Para recuperar contenidos, importar el `.mape` desde Perfiles. La importacion
agrega perfiles: no reemplaza los existentes ni restaura la version del programa.

## Desinstalacion

En Configuracion de Windows > Aplicaciones > Aplicaciones instaladas, buscar
Mapa de Eventos y elegir Desinstalar. Se quitan el programa y sus accesos
directos, pero se conservan los datos, ajustes y respaldos. No eliminar esas
carpetas manualmente sin una copia verificada.

## Generar futuras versiones

En la computadora de desarrollo, instalar las dependencias con `npm ci`.
Se requiere Internet para obtener los componentes de empaquetado y, cuando
corresponda, las herramientas de compilacion nativa de Windows.

1. Modificar `version` en `package.json` y actualizar `package-lock.json`.
2. Ejecutar `npm run test:profile-backup`.
3. Ejecutar `npm run package`.
4. Probar el instalador en un equipo de prueba antes de distribuirlo.

El empaquetado verifica TypeScript, compila React y Electron y genera el
instalador NSIS en `release/` con la version correspondiente.
La carpeta `release/` esta excluida de Git.

Se puede comprobar el contenido empaquetado sin usar datos reales con:

```powershell
.\node_modules\.bin\electron.cmd --disable-gpu --no-sandbox scripts/verify-package.cjs
```

Esta prueba ejecuta los archivos del ASAR con Electron y carpetas temporales;
no instala el programa ni modifica los perfiles reales. No sustituye la prueba
del asistente, accesos directos y desinstalacion en el equipo de destino.
