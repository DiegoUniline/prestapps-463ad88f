import UIKit
import WebKit
import UserNotifications
import Capacitor

/// La vista web de Capacitor, con el gesto de iPhone para volver deslizando desde el borde.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(BovedaPlugin())
        bridge?.registerPluginInstance(MarcoPlugin())
        webView?.allowsBackForwardNavigationGestures = true
        webView?.scrollView.bounces = false
        webView?.isOpaque = false
        webView?.backgroundColor = .clear
    }
}

/// Marco de la app: la vista web empieza debajo de la hora y la batería, y una cubierta con la marca tapa el arranque
/// y la vista previa del selector de apps (ahí se verían nombres y saldos).
class MarcoViewController: UIViewController {
    let web = MainViewController()
    private var cubierta: UIView?
    private var lista = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 246 / 255, green: 247 / 255, blue: 249 / 255, alpha: 1)
        addChild(web)
        view.addSubview(web.view)
        web.didMove(toParent: self)
        tapar()
        // Si la página no avisa, no se queda tapada.
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.yaAbrio() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let arriba = view.safeAreaInsets.top
        web.view.frame = CGRect(x: 0, y: arriba, width: view.bounds.width, height: view.bounds.height - arriba)
        cubierta?.frame = view.bounds
    }

    override var childForStatusBarStyle: UIViewController? { cubierta == nil ? web : nil }
    override var childForHomeIndicatorAutoHidden: UIViewController? { web }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }

    func tapar() {
        guard cubierta == nil, let nueva = UIStoryboard(name: "LaunchScreen", bundle: nil).instantiateInitialViewController()?.view else { return }
        nueva.frame = view.bounds
        view.addSubview(nueva)
        cubierta = nueva
        setNeedsStatusBarAppearanceUpdate()
    }

    func destapar() {
        guard lista, let vieja = cubierta else { return }
        cubierta = nil
        setNeedsStatusBarAppearanceUpdate()
        UIView.animate(withDuration: 0.2, animations: { vieja.alpha = 0 }, completion: { _ in vieja.removeFromSuperview() })
    }

    func yaAbrio() {
        guard !lista else { return }
        lista = true
        if UIApplication.shared.applicationState != .background { destapar() }
    }
}

@objc(MarcoPlugin)
public class MarcoPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MarcoPlugin"
    public let jsName = "Marco"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "lista", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tema", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "insignia", returnType: CAPPluginReturnPromise)
    ]
    private var marco: MarcoViewController? { bridge?.viewController?.parent as? MarcoViewController }

    /// La primera pantalla ya se pintó.
    @objc func lista(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.marco?.yaAbrio()
            call.resolve()
        }
    }

    /// Color detrás de la hora y la batería, y si sus letras van claras.
    @objc func tema(_ call: CAPPluginCall) {
        let numero = Int((call.getString("color") ?? "").dropFirst(), radix: 16) ?? 0xF6F7F9
        let oscuro = call.getBool("oscuro") ?? false
        DispatchQueue.main.async {
            self.marco?.view.backgroundColor = UIColor(red: CGFloat((numero >> 16) & 255) / 255, green: CGFloat((numero >> 8) & 255) / 255, blue: CGFloat(numero & 255) / 255, alpha: 1)
            self.bridge?.statusBarStyle = oscuro ? .lightContent : .darkContent
            self.marco?.setNeedsStatusBarAppearanceUpdate()
            call.resolve()
        }
    }

    /// Número sobre el ícono de la app.
    @objc func insignia(_ call: CAPPluginCall) {
        UNUserNotificationCenter.current().setBadgeCount(call.getInt("numero") ?? 0) { _ in call.resolve() }
    }
}
