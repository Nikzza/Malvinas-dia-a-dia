const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function createTestWindow() {
  class TestWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new EventEmitter();
      this.fullScreen = false;
      this.actions = [];
    }
    loadFile() {}
    loadURL() {}
    maximize() { this.actions.push("maximize"); }
    setFullScreen(value) { this.fullScreen = value; this.actions.push(`fullscreen:${value}`); }
    isFullScreen() { return this.fullScreen; }
    show() { this.actions.push("show"); }
  }
  const source = fs.readFileSync(path.join(__dirname, "../src/main/window.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  });
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    __dirname,
    process: { env: {} },
    require: (name) => name === "electron"
      ? { app: { isPackaged: true, getAppPath: () => __dirname }, BrowserWindow: TestWindow }
      : require(name)
  });
  return exports.createMainWindow();
}

test("Iniciar en pantalla completa antes de mostrar la ventana", () => {
  const window = createTestWindow();
  assert.equal(window.options.show, false);
  window.emit("ready-to-show");
  assert.deepEqual(window.actions, ["maximize", "fullscreen:true", "show"]);
});

test("F11 permite salir y volver a pantalla completa sin repetir al mantener la tecla", () => {
  const window = createTestWindow();
  window.emit("ready-to-show");
  let prevented = 0;
  const event = { preventDefault: () => prevented++ };
  const press = (type, isAutoRepeat = false) => window.webContents.emit(
    "before-input-event", event, { type, key: "F11", isAutoRepeat }
  );
  press("keyDown");
  assert.equal(window.isFullScreen(), false);
  press("keyDown", true);
  press("keyUp");
  assert.equal(window.isFullScreen(), false);
  press("keyDown");
  assert.equal(window.isFullScreen(), true);
  assert.equal(prevented, 3);
});

test("Escape no se intercepta y conserva su comportamiento en la interfaz", () => {
  const window = createTestWindow();
  window.emit("ready-to-show");
  window.webContents.emit("before-input-event", {
    preventDefault: () => assert.fail("No se debe interceptar Escape")
  }, { type: "keyDown", key: "Escape" });
  assert.equal(window.isFullScreen(), true);
});
