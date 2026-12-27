import Capacitor
import Foundation
import LocalAuthentication
import Security

/// Llavero de iOS para la sesión y el PIN. Lo «protegido» solo lo entrega el iPhone al reconocer la cara o la huella registradas
/// al guardarlo; si se registra otra o se quita el código del iPhone, iOS lo invalida. Lo demás queda cifrado en este equipo.
@objc(BovedaPlugin)
public class BovedaPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BovedaPlugin"
    public let jsName = "Boveda"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "disponible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "guardar", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "leer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "leerProtegido", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "borrar", returnType: CAPPluginReturnPromise)
    ]

    private let cola = DispatchQueue(label: "com.uniline.finamec.boveda")
    private static let instalada = "finamec.instalada"

    private func servicio(_ protegido: Bool) -> String { protegido ? "com.uniline.finamec.protegido" : "com.uniline.finamec.equipo" }
    private func ficha(_ clave: String, _ protegido: Bool) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: servicio(protegido), kSecAttrAccount as String: clave]
    }

    /// El llavero sobrevive a desinstalar la app: una instalación nueva empieza vacía.
    override public func load() {
        guard !UserDefaults.standard.bool(forKey: Self.instalada) else { return }
        for protegido in [true, false] {
            SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: servicio(protegido)] as CFDictionary)
        }
        UserDefaults.standard.set(true, forKey: Self.instalada)
    }

    /// Qué tiene este iPhone y si se puede usar ahora. No pregunta nada a la persona.
    @objc func disponible(_ call: CAPPluginCall) {
        let contexto = LAContext()
        var error: NSError?
        let lista = contexto.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        var tipo = "ninguna"
        switch contexto.biometryType {
        case .faceID: tipo = "face"
        case .touchID: tipo = "touch"
        default: break
        }
        call.resolve(["tipo": tipo, "motivo": lista ? "" : codigo(error)])
    }

    /// Guarda o reemplaza. No pide la cara: solo leer lo protegido la pide.
    @objc func guardar(_ call: CAPPluginCall) {
        guard let clave = call.getString("clave"), let datos = call.getString("valor")?.data(using: .utf8) else {
            call.reject("Faltan datos", "fallo")
            return
        }
        let protegido = call.getBool("protegido") ?? false
        cola.async {
            var nueva = self.ficha(clave, protegido)
            SecItemDelete(nueva as CFDictionary)
            nueva[kSecValueData as String] = datos
            if protegido {
                guard let acceso = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil) else {
                    call.reject("No se pudo preparar el llavero", "fallo")
                    return
                }
                nueva[kSecAttrAccessControl as String] = acceso
            } else {
                nueva[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            }
            let estado = SecItemAdd(nueva as CFDictionary, nil)
            if estado == errSecSuccess { call.resolve() } else { call.reject("No se pudo guardar (\(estado))", "fallo") }
        }
    }

    @objc func leer(_ call: CAPPluginCall) {
        let clave = call.getString("clave") ?? ""
        cola.async {
            let (valor, _) = self.buscar(self.ficha(clave, false), nil)
            call.resolve(["valor": valor ?? NSNull()])
        }
    }

    /// Pide la cara o la huella una sola vez y, si iOS la reconoce, entrega todo lo protegido.
    @objc func leerProtegido(_ call: CAPPluginCall) {
        let claves = call.getArray("claves", String.self) ?? []
        let contexto = LAContext()
        contexto.localizedFallbackTitle = "" // «Usar contraseña» lo ofrece la pantalla, no la ventana de iOS.
        contexto.localizedCancelTitle = "Cancelar"
        contexto.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "Entra a tu cuenta de FINAMEC") { paso, error in
            guard paso else {
                call.reject("No se reconoció", self.codigo(error as NSError?))
                return
            }
            self.cola.async {
                var valores: [String: Any] = [:]
                for clave in claves {
                    let (valor, estado) = self.buscar(self.ficha(clave, true), contexto)
                    if let valor = valor {
                        valores[clave] = valor
                    } else if estado != errSecItemNotFound && estado != errSecAuthFailed {
                        call.reject("No se pudo leer (\(estado))", estado == errSecUserCanceled ? "cancelada" : "fallo")
                        return
                    }
                }
                call.resolve(["valores": valores])
            }
        }
    }

    @objc func borrar(_ call: CAPPluginCall) {
        let clave = call.getString("clave") ?? ""
        let protegido = call.getBool("protegido") ?? false
        cola.async {
            let estado = SecItemDelete(self.ficha(clave, protegido) as CFDictionary)
            if estado == errSecSuccess || estado == errSecItemNotFound { call.resolve() } else { call.reject("No se pudo borrar (\(estado))", "fallo") }
        }
    }

    private func buscar(_ ficha: [String: Any], _ contexto: LAContext?) -> (String?, OSStatus) {
        var consulta = ficha
        consulta[kSecReturnData as String] = true
        consulta[kSecMatchLimit as String] = kSecMatchLimitOne
        if let contexto = contexto { consulta[kSecUseAuthenticationContext as String] = contexto }
        var hallado: CFTypeRef?
        let estado = SecItemCopyMatching(consulta as CFDictionary, &hallado)
        guard estado == errSecSuccess, let datos = hallado as? Data else { return (nil, estado) }
        return (String(data: datos, encoding: .utf8), estado)
    }

    private func codigo(_ error: NSError?) -> String {
        guard let error = error, error.domain == LAError.errorDomain, let causa = LAError.Code(rawValue: error.code) else { return "fallo" }
        switch causa {
        case .userCancel, .systemCancel, .appCancel, .userFallback: return "cancelada"
        case .biometryLockout: return "bloqueada"
        case .biometryNotEnrolled, .passcodeNotSet: return "sin_registrar"
        case .biometryNotAvailable: return "sin_permiso"
        case .authenticationFailed: return "no_reconocida"
        default: return "fallo"
        }
    }
}
