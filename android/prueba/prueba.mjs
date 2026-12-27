// Prueba la app en un Android de verdad (con huella): node android/prueba/prueba.mjs <serie> <apk>
// Imprime una línea por revisión y las capturas en base64 (CAPTURA nombre …).
import { execFileSync } from "node:child_process";
const [serie, apk] = process.argv.slice(2), APP = "com.uniline.finamec", puerto = 9000 + Number(serie.slice(-4)) % 1000;
const adb = (...a) => execFileSync("adb", ["-s", serie, ...a], { encoding: "utf8", timeout: 90_000, maxBuffer: 1e8 }).trim();
const sh = (c) => { try { return adb("shell", c); } catch (e) { return `error ${e.message.slice(0, 80)}`; } };
const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
let mal = 0;
const revisar = (t, ok, d = "") => { if (!ok) mal++; console.log(`::${ok ? "notice" : "error"} title=${serie}::${ok ? "ok" : "FALLA"} ${t} ${ok ? "" : JSON.stringify(d)?.slice(0, 400)}`); };
const captura = (n) => { const b = execFileSync("adb", ["-s", serie, "exec-out", "screencap", "-p"], { maxBuffer: 1e8 }); console.log(`CAPTURA ${serie}-${n} ${b.toString("base64")}`); };
const esperar = async (f, s = 30) => { for (let i = 0; i < s * 2; i++) { try { const r = await f(); if (r) return r; } catch { /* todavía no */ } await dormir(500); } return null; };

let ws, n = 0;
const espera = new Map();
async function conectar() {
  ws?.close();
  const pid = await esperar(() => /^\d+$/.test(sh(`pidof ${APP}`)) && sh(`pidof ${APP}`));
  const url = await esperar(async () => {
    adb("forward", `tcp:${puerto}`, `localabstract:webview_devtools_remote_${pid}`);
    return (await (await fetch(`http://127.0.0.1:${puerto}/json`)).json()).find((p) => p.type === "page")?.webSocketDebuggerUrl;
  }, 60);
  ws = new WebSocket(url);
  ws.onmessage = (m) => { const d = JSON.parse(m.data); espera.get(d.id)?.(d); espera.delete(d.id); };
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
}
const js = (expression) => new Promise((ok) => {
  const id = ++n;
  espera.set(id, (d) => ok(d.result?.exceptionDetails ? { fallo: d.result.exceptionDetails.exception?.description ?? "fallo" } : d.result?.result?.value));
  ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
});
const boveda = (m, o) => js(`Capacitor.nativePromise("Boveda", "${m}", ${JSON.stringify(o ?? {})}).then((v) => ({ v: v || null }), (e) => ({ codigo: e.code, texto: e.message }))`);
const abrir = async () => { sh(`am start -W -n ${APP}/.MainActivity`); await conectar(); return esperar(() => js(`location.pathname === "/actualiza.html" || document.querySelector("input") ? document.body.innerText.slice(0, 200) : ""`), 60); };
const arriba = () => sh("dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity'");
const pantalla = () => { sh("uiautomator dump /sdcard/v.xml"); return sh("cat /sdcard/v.xml"); };
function tocar(xml, re) {
  for (const x of xml.match(/<node [^>]+>/g) ?? []) {
    const t = `${/ text="([^"]*)"/.exec(x)?.[1]}|${/content-desc="([^"]*)"/.exec(x)?.[1]}`, b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(x);
    if (b && re.test(t) && / enabled="true"/.test(x)) { sh(`input tap ${(+b[1] + +b[3]) / 2} ${(+b[2] + +b[4]) / 2}`); return t; }
  }
  return null;
}
async function registrarHuella(dedo) {
  sh("am start -a android.settings.FINGERPRINT_ENROLL");
  await dormir(3000);
  for (let i = 0; i < 45; i++) {
    const v = pantalla();
    if (/Fingerprint added/i.test(v)) { tocar(v, /^(done|next)\|/i); await dormir(1500); sh("input keyevent HOME"); return true; }
    if (/password="true"/.test(v)) { sh("input text 1111"); sh("input keyevent 66"); }
    else if (!tocar(v, /^(i agree|agree|more|next|start|continue|ok|yes[^|]*)\|/i)) { sh("input swipe 540 1800 540 600 100"); try { adb("emu", "finger", "touch", dedo); await dormir(250); adb("emu", "finger", "remove"); } catch { /* sigue */ } }
    await dormir(900);
  }
  captura(`registro-${dedo}`);
  return false;
}
const conDedo = async (dedo, promesa) => { await dormir(2500); if (dedo) adb("emu", "finger", "touch", dedo); const r = await Promise.race([promesa, dormir(15000).then(() => "sin respuesta")]); try { adb("emu", "finger", "remove"); } catch { /* ya */ } return r; };

sh("settings put secure show_ime_with_hard_keyboard 1; settings put global window_animation_scale 0; settings put global animator_duration_scale 0");
console.log(adb("install", "-r", apk));
const texto = await abrir();
// Un visor web muy atrasado (el de fábrica de Android 10) no abre la app, pero la bóveda se prueba igual.
const vieja = (await js("location.pathname")) === "/actualiza.html";
revisar(vieja ? "visor atrasado: pide actualizar" : "abre y muestra la entrada", (vieja ? /Actualiza Chrome/ : /contraseña/i).test(texto ?? ""), texto);
await dormir(4000);
captura("1-entrada");
revisar("arranca en página segura", (await js("location.origin")) === "https://localhost");
console.log(serie, "visor", await js("navigator.userAgent.match(/Chrome.[0-9.]+/)[0]"));

let r = await boveda("disponible");
revisar("sin huella registrada lo dice", r.v?.motivo === "sin_registrar", r);
r = await boveda("guardar", { clave: "sesion", valor: "x", protegido: true });
revisar("sin huella no guarda lo protegido", r.codigo === "fallo", r);
await boveda("guardar", { clave: "prueba", valor: "ñandú ✓ 1", protegido: false });
r = await boveda("leer", { clave: "prueba" });
revisar("guarda y lee cifrado", r.v?.valor === "ñandú ✓ 1", r);
r = await boveda("leer", { clave: "nada" });
revisar("lo que no existe es nulo", r.v && r.v.valor === null, r);
r = await boveda("leerProtegido", { claves: ["sesion"] });
revisar("sin nada protegido no pregunta", r.v && Object.keys(r.v.valores).length === 0, r);
const caja = sh(`run-as ${APP} cat shared_prefs/boveda.xml`);
revisar("en el disco no se lee nada", /e\.prueba/.test(caja) && !/ñandú/.test(caja), caja);

if (!vieja) {
const [x, y] = await js(`(() => { const b = document.querySelector("input").getBoundingClientRect(); return [(b.x + b.width / 2) * devicePixelRatio, (b.y + b.height / 2) * devicePixelRatio]; })()`);
const alto = await js("innerHeight");
sh(`input tap ${Math.round(x)} ${Math.round(y) + 100}`);
await dormir(2500);
captura("2-teclado");
revisar("con el teclado la página se encoge", (await js("innerHeight")) < alto - 100, [alto, await js("innerHeight")]);
sh("input keyevent 4");
await dormir(1000);

sh(`am start -W -a android.intent.action.VIEW -d finamec://soporte ${APP}`);
revisar("un enlace finamec:// abre su pantalla", await esperar(() => js(`location.pathname === "/soporte"`), 10), await js("location.href"));
await dormir(1000);
captura("3-soporte");
console.log(serie, "barras", sh("dumpsys window | grep -iE 'mAppearance|LIGHT_STATUS|mLastAppearance|apr=' | head -8"));
sh("input keyevent 4");
revisar("volver regresa una pantalla", await esperar(() => js(`location.pathname !== "/soporte"`), 10), await js("location.href"));
await dormir(800);
sh("input keyevent 4");
await dormir(2000);
revisar("volver en la entrada la deja en segundo plano", !arriba().includes(APP) && /\d/.test(sh(`pidof ${APP}`)), arriba());
}

sh("locksettings set-pin 1111");
const registrada = await registrarHuella(1);
revisar("registra una huella en el teléfono", registrada);
sh(`am force-stop ${APP}`);
await abrir();
r = await boveda("leer", { clave: "prueba" });
revisar("lo guardado sigue al cerrar la app", r.v?.valor === "ñandú ✓ 1", r);
if (registrada) {
  r = await boveda("disponible");
  revisar("con huella está lista", r.v?.tipo === "huella" && r.v.motivo === "", r);
  const larga = "s".repeat(6000);
  const g = [await boveda("guardar", { clave: "sesion", valor: larga, protegido: true }), await boveda("guardar", { clave: "pin", valor: "4321", protegido: true })];
  revisar("guarda protegido sin preguntar", g.every((x) => "v" in x), g);
  let p = boveda("leerProtegido", { claves: ["sesion", "pin", "otra"] });
  await dormir(2000);
  captura("4-huella");
  r = await conDedo(1, p);
  revisar("una huella abre las dos cosas", r.v?.valores?.sesion === larga && r.v.valores.pin === "4321" && !("otra" in r.v.valores), r);
  p = boveda("leerProtegido", { claves: ["pin"] });
  await dormir(2500);
  sh("input keyevent 4");
  r = await conDedo(null, p);
  revisar("cancelar lo dice y no entrega nada", r.codigo === "cancelada" && !r.v, r);
  sh(`am force-stop ${APP}`);
  await abrir();
  r = await conDedo(1, boveda("leerProtegido", { claves: ["pin"] }));
  revisar("también al abrir desde cero", r.v?.valores?.pin === "4321", r);
  await boveda("borrar", { clave: "sesion", protegido: true });
  r = await conDedo(1, boveda("leerProtegido", { claves: ["sesion", "pin"] }));
  revisar("borra solo lo pedido", r.v && !("sesion" in r.v.valores) && r.v.valores.pin === "4321", r);
  if (await registrarHuella(2)) {
    await abrir();
    r = await conDedo(null, boveda("leerProtegido", { claves: ["pin"] }));
    revisar("con otra huella registrada se invalida", r.v && Object.keys(r.v.valores).length === 0, r);
    await boveda("guardar", { clave: "pin", valor: "99", protegido: true });
    r = await conDedo(2, boveda("leerProtegido", { claves: ["pin"] }));
    revisar("y se puede activar de nuevo", r.v?.valores?.pin === "99", r);
  } else revisar("registra otra huella", false);
}
await js(`document.documentElement.classList.add("dark")`);
await dormir(1500);
captura("5-oscuro");
sh("input keyevent 187");
await dormir(2500);
captura("6-recientes");
const fallas = sh(`logcat -d -b crash | grep -A8 "Process: ${APP}"`);
revisar("sin cierres inesperados", !fallas.includes(APP), fallas);
ws.close();
process.exit(mal ? 1 : 0);
