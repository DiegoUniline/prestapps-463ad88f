// Llena la ficha de App Store Connect: textos, capturas, edades, precio, revisión y TestFlight. Se puede repetir.
// Solo la envía a revisión con el commit [enviar]. Lo que falle se avisa y sigue con lo demás.
import { createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, sign } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const APP = "6852662174", VERSION = "1.0.0", WEB = "https://finamec.com", IDIOMA = "es-MX";
const FICHA = {
  subtitle: "Préstamos y cobranza",
  keywords: "préstamos,cobranza,cobrador,crédito,ruta,cartera,pagos,cobros,abonos,caja,financiera,recibos",
  promotionalText: "Tu ruta, tus cobros y tu cartera en el teléfono. Entra directo con Face ID y trabaja aunque no haya señal.",
  description: `FINAMEC es el sistema para empresas que administran sus propios préstamos y su cobranza.

PARA EL COBRADOR
• La ruta del día ordenada, con lo que toca cobrar a cada cliente
• Registra pagos, visitas y promesas en segundos
• Comparte el recibo por WhatsApp
• Trabaja sin señal: lo pendiente sube cuando vuelve internet

PARA EL SUPERVISOR
• Quién pagó, quién falta y quién no abonó, durante el día
• Mapa de visitas y avance de cada cobrador
• Cierre del día para que ningún cliente se quede sin atender

PARA EL DUEÑO
• Cartera, atrasos, cajas, gastos y ganancia en un solo lugar
• Riesgo de cada crédito explicado con claridad
• Permisos por persona y registro de cada cambio

SEGURIDAD
• Entra directo con Face ID o Touch ID
• Cada empresa ve solo su información

FINAMEC es una herramienta de administración para empresas. No otorga préstamos, no es una entidad financiera y no recibe solicitudes de crédito del público. Para entrar necesitas una cuenta creada por el administrador de tu empresa.`,
};
const NOTAS = `FINAMEC is a B2B management tool. Companies use it to manage loans they have already granted and their collection staff. The app does NOT offer, broker or grant loans to consumers, does not take loan applications from the public, and does not move money.

ACCESS: There is no public sign-up in the app. Each company's administrator creates accounts for its employees. The service is sold directly to businesses for use by their staff (guideline 3.1.3(c)); the app shows no prices and no purchase links.

DEMO: The demo account is an administrator of "Crédito Demo", a company with fictitious customers and data only. No messages are sent to real people.

HOW TO TEST: Sign in. Tap "Cobrar" to see the collector's route, choose a customer and register a payment or a visit. Use the menu (top left) for Supervisión, Cierre del día, Riesgo and Cajas.

FACE ID: Offered after signing in; also in menu > Mi cuenta. It protects the saved session in the iOS Keychain.

ACCOUNT DELETION: Menu > Mi cuenta > Eliminar mi cuenta. (Please avoid completing it with the demo account.)

LOCATION: Used only while the app is open, when registering a payment or visit and to show the map.

AI: If a company enables its WhatsApp assistant, message content is processed by Google Gemini. The app asks for permission before opening conversations.`;

const pem = () => {
  let s = process.env.APPLE_PRIVATE_KEY.trim().replace(/\\[rn]/g, "\n").replace(/["'\s\u200B]/g, "");
  if (s.startsWith("LS0t")) s = Buffer.from(s, "base64").toString().replace(/\s/g, "");
  return createPrivateKey({ key: Buffer.from(s.replace(/^-+BEGINPRIVATEKEY-+/, "").replace(/-+ENDPRIVATEKEY-+$/, ""), "base64"), format: "der", type: "pkcs8" });
};
const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const ahora = Math.floor(Date.now() / 1000);
const cuerpo = `${b({ alg: "ES256", kid: process.env.APPLE_KEY_ID, typ: "JWT" })}.${b({ iss: process.env.APPLE_ISSUER_ID, iat: ahora, exp: ahora + 1100, aud: "appstoreconnect-v1" })}`;
const token = `${cuerpo}.${sign("sha256", Buffer.from(cuerpo), { key: pem(), dsaEncoding: "ieee-p1363" }).toString("base64url")}`;

async function api(metodo, ruta, data) {
  const r = await fetch(ruta.startsWith("http") ? ruta : `https://api.appstoreconnect.apple.com/${/^v\d/.test(ruta) ? "" : "v1/"}${ruta}`, {
    method: metodo, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: data ? JSON.stringify(data) : undefined,
  });
  const t = await r.text();
  if (!r.ok) {
    let m = t.slice(0, 300);
    try { m = JSON.parse(t).errors.map((e) => `${e.code}: ${e.detail} ${e.source?.pointer ?? ""}${Object.values(e.meta?.associatedErrors ?? {}).flat().map((x) => ` [${x.detail}]`).join("")}`).join(" | "); } catch { /* sin detalle */ }
    throw new Error(`${r.status} ${m}`);
  }
  return t ? JSON.parse(t) : null;
}
const rel = (type, id) => ({ data: { type, id } });
const cambiar = (type, id, attributes, relationships) => api("PATCH", `${type}/${id}`, { data: { type, id, attributes, relationships } });
const crear = (type, attributes, relationships) => api("POST", type, { data: { type, attributes, relationships } });

let fallas = 0;
const linea = (tipo, t, m) => console.log(`::${tipo} title=${t}::${String(m).replace(/[\r\n]+/g, " ").replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "(correo)")}`);
const hechos = [];
async function paso(nombre, f) {
  if (process.env.SOLO && process.env.SOLO !== nombre) return true;
  try { const r = await f(); hechos.push(["string", "number"].includes(typeof r) ? `${nombre} (${r})` : nombre); return true; } catch (e) { fallas++; linea("error", nombre, e.message); return false; }
}

// Sobre cerrado: lo privado (contraseña de prueba, video) viaja cifrado para esta llave, que nace de la de Apple y nunca sale de aquí.
const semilla = createHash("sha256").update("finamec-sobre").update(pem().export({ type: "pkcs8", format: "der" })).digest();
const sobre = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b656e04220420", "hex"), semilla]), format: "der", type: "pkcs8" });
function abrir(d) {
  const otra = createPublicKey({ key: d.subarray(0, 44), format: "der", type: "spki" });
  const c = createDecipheriv("aes-256-gcm", createHash("sha256").update(diffieHellman({ privateKey: sobre, publicKey: otra })).digest(), d.subarray(44, 56));
  c.setAuthTag(d.subarray(56, 72));
  return Buffer.concat([c.update(d.subarray(72)), c.final()]);
}
if (process.env.SOLO === "llave") {
  linea("notice", "Llave", createPublicKey(sobre).export({ type: "spki", format: "der" }).toString("base64"));
  process.exit(0);
}

const app = (await api("GET", `apps/${APP}`)).data;
const versiones = (await api("GET", `apps/${APP}/appStoreVersions?filter[platform]=IOS&limit=5`)).data;
const version = versiones.find((v) => v.attributes.versionString === VERSION) ?? versiones.find((v) => v.attributes.appStoreState === "PREPARE_FOR_SUBMISSION")
  ?? (await crear("appStoreVersions", { platform: "IOS", versionString: VERSION }, { app: rel("apps", APP) })).data;
const info = (await api("GET", `apps/${APP}/appInfos?limit=5`)).data.find((i) => !["READY_FOR_SALE", "READY_FOR_DISTRIBUTION"].includes(i.attributes.appStoreState ?? i.attributes.state));
const builds = (await api("GET", `builds?filter[app]=${APP}&sort=-uploadedDate&limit=5`)).data;
const build = builds.find((x) => x.attributes.processingState === "VALID" && !x.attributes.expired);
linea("notice", "Estado", `${app.attributes.name} ${app.attributes.primaryLocale}; versión ${version.attributes.versionString} ${version.attributes.appStoreState}; compilaciones ${builds.map((x) => `${x.attributes.version} ${x.attributes.processingState}`).join(", ") || "ninguna"}`);

await paso("derechos de contenido", () => cambiar("apps", APP, { contentRightsDeclaration: "USES_THIRD_PARTY_CONTENT" })); // mapas de OpenStreetMap
await paso("versión", () => cambiar("appStoreVersions", version.id, { versionString: VERSION, copyright: "2026 Uniline", releaseType: "MANUAL" }));
await paso("compilación", async () => { if (!build) throw new Error("Apple sigue procesando"); await api("PATCH", `appStoreVersions/${version.id}/relationships/build`, rel("builds", build.id)); return build.attributes.version; });

const textosInfo = (await api("GET", `appInfos/${info.id}/appInfoLocalizations?limit=50`)).data;
await paso("nombre y privacidad", async () => {
  const a = { subtitle: FICHA.subtitle, privacyPolicyUrl: `${WEB}/privacidad` };
  const l = textosInfo.find((x) => x.attributes.locale === IDIOMA) ?? textosInfo.find((x) => x.attributes.locale === app.attributes.primaryLocale);
  if (l) await cambiar("appInfoLocalizations", l.id, a); else await crear("appInfoLocalizations", { ...a, locale: IDIOMA, name: app.attributes.name }, { appInfo: rel("appInfos", info.id) });
});
await paso("categoría", () => cambiar("appInfos", info.id, undefined, { primaryCategory: rel("appCategories", "BUSINESS"), secondaryCategory: rel("appCategories", "FINANCE") }));
await paso("edades", async () => {
  const d = (await api("GET", `appInfos/${info.id}/ageRatingDeclaration`)).data;
  const NIVEL = /^(alcohol|contests|gamblingSimulated|gunsOr|horror|mature|medical|profanity|sexual|violence)/, SI_NO = /^(gambling|lootBox|messagingAndChat|parentalControls|ageAssurance|unrestrictedWebAccess|userGeneratedContent|healthOrWellnessTopics|advertising)$/;
  const a = {};
  for (const k of Object.keys(d.attributes)) if (NIVEL.test(k)) a[k] = "NONE"; else if (SI_NO.test(k)) a[k] = k === "messagingAndChat";
  await cambiar("ageRatingDeclarations", d.id, a);
  return Object.keys(a).length;
});

const textos = (await api("GET", `appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`)).data;
let texto = textos.find((x) => x.attributes.locale === IDIOMA) ?? textos.find((x) => x.attributes.locale === app.attributes.primaryLocale);
await paso("descripción", async () => {
  const a = { description: FICHA.description, keywords: FICHA.keywords, promotionalText: FICHA.promotionalText, supportUrl: `${WEB}/soporte`, marketingUrl: WEB };
  if (texto) await cambiar("appStoreVersionLocalizations", texto.id, a); else texto = (await crear("appStoreVersionLocalizations", { ...a, locale: IDIOMA }, { appStoreVersion: rel("appStoreVersions", version.id) })).data;
});
await paso("capturas", async () => {
  const carpeta = new URL(".", import.meta.url), fotos = readdirSync(carpeta).filter((f) => f.endsWith(".jpg")).sort().map((n) => ({ n, d: readFileSync(new URL(n, carpeta)) }));
  const juegos = (await api("GET", `appStoreVersionLocalizations/${texto.id}/appScreenshotSets?limit=50`)).data;
  const juego = juegos.find((j) => j.attributes.screenshotDisplayType === "APP_IPHONE_67") ?? (await crear("appScreenshotSets", { screenshotDisplayType: "APP_IPHONE_67" }, { appStoreVersionLocalization: rel("appStoreVersionLocalizations", texto.id) })).data;
  const suma = (d) => createHash("md5").update(d).digest("hex");
  const antes = (await api("GET", `appScreenshotSets/${juego.id}/appScreenshots?limit=20`)).data;
  if (antes.length === fotos.length && fotos.every((f, i) => antes[i].attributes.sourceFileChecksum === suma(f.d))) return "ya estaban";
  // Solo se reemplazan las que subió este script.
  for (const v of antes) if (/^\d-\w+\.jpg$/.test(v.attributes.fileName)) await api("DELETE", `appScreenshots/${v.id}`);
  const ids = [];
  for (const { n, d } of fotos) {
    const s = (await crear("appScreenshots", { fileName: n, fileSize: d.length }, { appScreenshotSet: rel("appScreenshotSets", juego.id) })).data;
    for (const o of s.attributes.uploadOperations) {
      const r = await fetch(o.url, { method: o.method, headers: Object.fromEntries(o.requestHeaders.map((h) => [h.name, h.value])), body: d.subarray(o.offset, o.offset + o.length) });
      if (!r.ok) throw new Error(`${n}: ${r.status}`);
    }
    await cambiar("appScreenshots", s.id, { uploaded: true, sourceFileChecksum: suma(d) });
    ids.push(s.id);
  }
  await new Promise((ok) => setTimeout(ok, 15000));
  const est = await Promise.all(ids.map(async (i) => (await api("GET", `appScreenshots/${i}`)).data.attributes.assetDeliveryState));
  const mal = est.filter((e) => e.state === "FAILED");
  if (mal.length) throw new Error(JSON.stringify(mal.map((e) => e.errors)));
  return ids.length;
});

await paso("precio gratis", async () => {
  const hay = await api("GET", `apps/${APP}/appPriceSchedule?include=manualPrices`).catch(() => null);
  if (hay?.included?.length) return "ya tenía";
  const punto = (await api("GET", `apps/${APP}/appPricePoints?filter[territory]=MEX&limit=20`)).data.find((p) => Number(p.attributes.customerPrice) === 0);
  await api("POST", "appPriceSchedules", { data: { type: "appPriceSchedules", relationships: { app: rel("apps", APP), baseTerritory: rel("territories", "MEX"), manualPrices: { data: [{ type: "appPrices", id: "${p}" }] } } },
    included: [{ type: "appPrices", id: "${p}", attributes: { startDate: null }, relationships: { appPricePoint: rel("appPricePoints", punto.id) } }] });
});
await paso("países", async () => {
  if (await api("GET", `v1/apps/${APP}/appAvailabilityV2`).catch(() => null)) return "ya estaban";
  const todos = (await api("GET", "territories?limit=200")).data.map((t) => t.id), si = new Set(["MEX", "USA", "GTM", "HND", "SLV", "NIC", "CRI", "PAN", "COL", "PER", "ECU", "BOL", "CHL", "ARG", "URY", "PRY", "DOM"]);
  await api("POST", "v2/appAvailabilities", { data: { type: "appAvailabilities", attributes: { availableInNewTerritories: false }, relationships: { app: rel("apps", APP), territoryAvailabilities: { data: todos.map((t) => ({ type: "territoryAvailabilities", id: `\${${t}}` })) } } },
    included: todos.map((t) => ({ type: "territoryAvailabilities", id: `\${${t}}`, attributes: { available: si.has(t) }, relationships: { territory: rel("territories", t) } })) });
  return `${si.size}`;
});

await paso("datos para la revisión", async () => {
  const a = { contactFirstName: "Soporte", contactLastName: "Uniline", contactPhone: "+52 317 103 5768", contactEmail: "soporte@uniline.mx", demoAccountName: "revision@finamec.com", demoAccountRequired: true, notes: NOTAS };
  const d = (await api("GET", `appStoreVersions/${version.id}/appStoreReviewDetail`).catch(() => null))?.data;
  if (d) await cambiar("appStoreReviewDetails", d.id, a); else await crear("appStoreReviewDetails", a, { appStoreVersion: rel("appStoreVersions", version.id) });
  return "falta escribir la contraseña de prueba";
});

await paso("TestFlight", async () => {
  const grupos = (await api("GET", `betaGroups?filter[app]=${APP}&limit=50`)).data;
  const grupo = grupos.find((g) => g.attributes.isInternalGroup) ?? (await crear("betaGroups", { name: "Equipo", isInternalGroup: true, hasAccessToAllBuilds: true }, { app: rel("apps", APP) })).data;
  if (build && !grupo.attributes.hasAccessToAllBuilds) await api("POST", `betaGroups/${grupo.id}/relationships/builds`, { data: [{ type: "builds", id: build.id }] });
  // El dueño de la cuenta, sin escribir su correo aquí.
  const dueno = (await api("GET", "users?filter[roles]=ACCOUNT_HOLDER&limit=1")).data[0]?.attributes;
  const dentro = (await api("GET", `betaGroups/${grupo.id}/betaTesters?limit=50`)).data;
  const esta = () => dentro.some((t) => createHash("sha256").update((t.attributes.email ?? "").toLowerCase()).digest("hex") === process.env.PROBADOR);
  if (!esta()) {
    const huella = createHash("sha256").update((dueno?.username ?? "").toLowerCase()).digest("hex");
    if (huella !== process.env.PROBADOR) throw new Error(`el correo pedido no está en el grupo y no es el del dueño de la cuenta; en el grupo hay ${dentro.length}`);
    await crear("betaTesters", { email: dueno.username, firstName: dueno.firstName, lastName: dueno.lastName }, { betaGroups: { data: [{ type: "betaGroups", id: grupo.id }] } });
  }
  if (build) {
    const l = (await api("GET", `builds/${build.id}/betaBuildLocalizations`)).data, a = { whatsNew: "Cobro de créditos en jurídico con aviso y aviso de privacidad con titular. Prueba un cobro, una visita y el mapa." };
    const x = l.find((y) => y.attributes.locale === IDIOMA) ?? l[0];
    if (x) await cambiar("betaBuildLocalizations", x.id, a); else await crear("betaBuildLocalizations", { ...a, locale: IDIOMA }, { build: rel("builds", build.id) });
  }
  const lista = (await api("GET", `betaGroups/${grupo.id}/betaTesters?limit=50`)).data;
  const yo = lista.find((t) => createHash("sha256").update((t.attributes.email ?? "").toLowerCase()).digest("hex") === process.env.PROBADOR);
  let aviso = "";
  if (yo && !["ACCEPTED", "INSTALLED"].includes(yo.attributes.state)) {
    aviso = await crear("betaTesterInvitations", undefined, { betaTester: rel("betaTesters", yo.id), app: rel("apps", APP) }).then(() => "invitación reenviada", (e) => `no se pudo reenviar: ${e.message}`);
  }
  const cuenta = (await api("GET", "users?limit=100")).data.filter((u) => createHash("sha256").update((u.attributes.username ?? "").toLowerCase()).digest("hex") === process.env.PROBADOR).length;
  linea("notice", "Probador", `estado ${yo?.attributes.state ?? "no está"}, tipo ${yo?.attributes.inviteType ?? "-"}; es usuario de la cuenta: ${cuenta ? "sí" : "no"}; en el grupo ${lista.map((t) => t.attributes.state).join(", ")}; todas las compilaciones ${grupo.attributes.hasAccessToAllBuilds}. ${aviso}`);
  const det = build && (await api("GET", `builds/${build.id}/buildBetaDetail`)).data.attributes.internalBuildState;
  return `grupo ${grupo.attributes.name}; probador incluido; compilación ${build?.attributes.version ?? "-"} ${det ?? ""}`;
});

await paso("video", async () => {
  if (process.env.SOLO !== "video") return "sin cambios";
  const nombre = "revision.mp4", d = (await api("GET", `appStoreVersions/${version.id}/appStoreReviewDetail`)).data;
  const caja = JSON.parse(abrir(Buffer.from(readFileSync(new URL("sobre.txt", import.meta.url), "utf8"), "base64")).toString());
  await cambiar("appStoreReviewDetails", d.id, { demoAccountPassword: caja.clave });
  const r = await fetch(caja.video);
  if (!r.ok) throw new Error(`no se pudo leer el video: ${r.status}`);
  const v = abrir(Buffer.from(await r.arrayBuffer())), suma = createHash("md5").update(v).digest("hex");
  // Solo se reemplaza el que subió este script.
  for (const a of (await api("GET", `appStoreReviewDetails/${d.id}/appStoreReviewAttachments?limit=10`)).data) if (a.attributes.fileName === nombre) await api("DELETE", `appStoreReviewAttachments/${a.id}`);
  const s = (await crear("appStoreReviewAttachments", { fileName: nombre, fileSize: v.length }, { appStoreReviewDetail: rel("appStoreReviewDetails", d.id) })).data;
  for (const o of s.attributes.uploadOperations) {
    const x = await fetch(o.url, { method: o.method, headers: Object.fromEntries(o.requestHeaders.map((h) => [h.name, h.value])), body: v.subarray(o.offset, o.offset + o.length) });
    if (!x.ok) throw new Error(`subida: ${x.status}`);
  }
  await cambiar("appStoreReviewAttachments", s.id, { uploaded: true, sourceFileChecksum: suma });
  let e;
  for (let i = 0; i < 6 && !["COMPLETE", "FAILED"].includes(e?.state); i++) { await new Promise((ok) => setTimeout(ok, 5000)); e = (await api("GET", `appStoreReviewAttachments/${s.id}`)).data.attributes.assetDeliveryState; }
  if (e.state === "FAILED") throw new Error(JSON.stringify(e.errors));
  return `${Math.round(v.length / 1e6)} MB, ${e.state}; contraseña de prueba guardada`;
});

// Solo con [enviar]. Al aprobarse no se publica sola: la versión es de salida manual.
if (process.env.SOLO === "enviar") await paso("enviar", async () => {
  const b = (await api("GET", `appStoreVersions/${version.id}/build`)).data;
  if (!b || b.id !== build?.id) throw new Error("la versión no tiene la última compilación");
  if (version.attributes.releaseType !== "MANUAL") throw new Error("la salida no es manual");
  const d = (await api("GET", `appStoreVersions/${version.id}/appStoreReviewDetail`)).data;
  if (!d.attributes.demoAccountName || !d.attributes.demoAccountPassword) throw new Error("falta la cuenta de prueba");
  const abiertas = (await api("GET", `reviewSubmissions?filter[app]=${APP}&filter[platform]=IOS&limit=20`)).data;
  if (abiertas.some((x) => ["WAITING_FOR_REVIEW", "IN_REVIEW"].includes(x.attributes.state))) return "ya estaba enviada";
  const envio = abiertas.find((x) => x.attributes.state === "READY_FOR_REVIEW") ?? (await crear("reviewSubmissions", { platform: "IOS" }, { app: rel("apps", APP) })).data;
  const items = (await api("GET", `reviewSubmissions/${envio.id}/items?limit=20`)).data;
  if (!items.length) await crear("reviewSubmissionItems", undefined, { reviewSubmission: rel("reviewSubmissions", envio.id), appStoreVersion: rel("appStoreVersions", version.id) });
  const fin = (await cambiar("reviewSubmissions", envio.id, { submitted: true })).data.attributes;
  return `compilación ${b.attributes.version}, estado ${fin.state}`;
});

linea("notice", "Ficha", `Listo: ${hechos.join(", ")}.${process.env.SOLO === "enviar" ? "" : " No se envió a revisión."}`);
process.exitCode = fallas ? 1 : 0;
