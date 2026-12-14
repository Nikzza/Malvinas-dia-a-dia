const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { app, dialog, session } = require("electron");

const archive = path.resolve(__dirname, "../release/win-unpacked/resources/app.asar");
assert.ok(fs.existsSync(archive), "Build the installer first with npm run package.");
assert.equal(
  JSON.parse(fs.readFileSync(path.join(archive, "package.json"))).version,
  require("../package.json").version,
  "La version empaquetada debe coincidir con la del proyecto."
);
const localesDirectory = path.resolve(__dirname, "../release/win-unpacked/locales");
assert.deepEqual(
  fs.readdirSync(localesDirectory).filter((name) => name.endsWith(".pak")).sort(),
  ["en-US.pak", "es.pak", "pt-BR.pak"],
  "El paquete debe incluir solo espanol, ingles y portugues."
);
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mapa-package-test-"));
for (const name of ["documents", "appData", "userData"]) {
  const directory = path.join(root, name);
  fs.mkdirSync(directory);
  app.setPath(name, directory);
}
fs.mkdirSync(path.join(root, "appData", "mapa-malvinas"));
app.getAppPath = () => archive;
app.getVersion = () => JSON.parse(fs.readFileSync(path.join(archive, "package.json"))).version;
app.disableHardwareAcceleration();
delete process.env.VITE_DEV_SERVER_URL;
// Probar solo los archivos instalados, con datos aislados y sin acceso a la red.
process.chdir(root);
const failures = [];
const timer = setTimeout(() => fail(new Error("Packaged startup timed out.")), 30000);
function fail(error) {
  console.error(error);
  clearTimeout(timer);
  app.exit(1);
}
dialog.showErrorBox = (title, message) => fail(new Error(`${title}: ${message}`));
app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: /^https?:/.test(details.url) });
  });
  session.defaultSession.webRequest.onErrorOccurred((details) => {
    if (details.url.startsWith("file:")) failures.push(`${details.url}: ${details.error}`);
  });
});
app.on("browser-window-created", (_event, window) => {
  // Comprobar las solicitudes de pantalla completa sin mostrar una ventana de prueba.
  let fullScreen = false;
  window.setFullScreen = (value) => { fullScreen = value; };
  window.isFullScreen = () => fullScreen;
  const ready = new Promise((resolve) => window.once("ready-to-show", resolve));
  window.show = () => {};
  window.maximize = () => {};
  window.webContents.on("preload-error", (_event, _file, error) => fail(error));
  window.webContents.on("did-finish-load", async () => {
    try {
      await ready;
      assert.equal(fullScreen, true, "El paquete debe iniciar en pantalla completa.");
      let prevented = false;
      const event = { preventDefault: () => { prevented = true; } };
      const input = { type: "keyDown", key: "F11", isAutoRepeat: false };
      window.webContents.emit("before-input-event", event, input);
      assert.equal(fullScreen, false, "F11 debe permitir salir de pantalla completa.");
      assert.equal(prevented, true);
      window.webContents.emit("before-input-event", event, input);
      assert.equal(fullScreen, true, "F11 debe permitir volver a pantalla completa.");
      const result = await window.webContents.executeJavaScript(`(async () => {
        await document.fonts.ready;
        const profiles = await window.mapaMalvinas.initializeProfiles([]);
        for (let attempt = 0; attempt < 100 && !document.querySelector('button'); attempt++) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        return {
          text: document.body.innerText,
          profiles: profiles.length,
          fonts: document.fonts.check('16px "Josefin Sans"'),
          buttons: document.querySelectorAll('button').length
        };
      })()`);
      assert.equal(result.profiles, 0, "The installer must not contain personal profiles.");
      assert.ok(result.buttons > 0, "React did not render the interface.");
      assert.match(result.text, /MAPA|PERFIL/i);
      assert.ok(result.fonts, "Local fonts must load without internet.");
      assert.deepEqual(failures, [], "Some packaged resources failed to load.");
      const { getDatabase } = require(path.join(archive, "dist-electron/db/connection.js"));
      assert.equal(getDatabase().pragma("integrity_check", { simple: true }), "ok");
      getDatabase().close();
      console.log("Verificaciones correctas: version, idiomas, pantalla completa, F11, React, IPC, SQLite e interfaz sin conexion.");
      clearTimeout(timer);
      app.exit(0);
    } catch (error) {
      fail(error);
    }
  });
});
require(path.join(archive, "dist-electron/main/index.js"));
