package com.uniline.finamec;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.UnrecoverableKeyException;
import java.security.spec.MGF1ParameterSpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import javax.crypto.spec.SecretKeySpec;

/**
 * La sesión y el PIN, cifrados con llaves que viven en el chip del teléfono (Android Keystore).
 * Lo «protegido» se guarda sin preguntar y solo se lee si el teléfono reconoce a la persona: se cifra con una llave pública (CANDADO)
 * cuya pareja está cerrada con otra del chip (HUELLA) que pide la huella en cada uso. Así una sola lectura abre todo.
 * Si se registra otra huella, Android invalida HUELLA y se entra de nuevo con contraseña.
 */
@CapacitorPlugin(name = "Boveda")
public class BovedaPlugin extends Plugin {

    private static final String CHIP = "AndroidKeyStore", EQUIPO = "finamec.equipo", HUELLA = "finamec.huella";
    private static final String PUBLICA = "candado.publica", PRIVADA = "candado.privada", LLAVE = "candado.llave";
    private static final OAEPParameterSpec OAEP = new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT);
    private final ExecutorService cola = Executors.newSingleThreadExecutor();

    private SharedPreferences caja() {
        return getContext().getSharedPreferences("boveda", Context.MODE_PRIVATE);
    }

    private static String nombre(String clave, boolean protegido) {
        return (protegido ? "p." : "e.") + clave;
    }

    /** Qué tiene este teléfono y si se puede usar ahora. No pregunta nada a la persona. */
    @PluginMethod
    public void disponible(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        boolean huella = pm.hasSystemFeature(PackageManager.FEATURE_FINGERPRINT);
        boolean rostro = Build.VERSION.SDK_INT >= 29 && pm.hasSystemFeature(PackageManager.FEATURE_FACE);
        String tipo = huella ? "huella" : rostro ? "rostro" : "ninguna", motivo;
        switch (BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)) {
            case BiometricManager.BIOMETRIC_SUCCESS: motivo = ""; break;
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED: motivo = "sin_registrar"; break;
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE: motivo = "sin_registrar"; tipo = "ninguna"; break;
            default: motivo = "fallo";
        }
        JSObject r = new JSObject();
        r.put("tipo", tipo);
        r.put("motivo", motivo);
        call.resolve(r);
    }

    /** Guarda o reemplaza. No pide la huella: solo leer lo protegido la pide. */
    @PluginMethod
    public void guardar(PluginCall call) {
        String clave = call.getString("clave"), valor = call.getString("valor");
        if (clave == null || valor == null) { call.reject("Faltan datos", "fallo"); return; }
        boolean protegido = Boolean.TRUE.equals(call.getBoolean("protegido", false));
        cola.execute(() -> {
            try {
                byte[] datos = valor.getBytes(StandardCharsets.UTF_8);
                String cerrado;
                if (protegido) {
                    SecretKey una = nuevaLlave();
                    cerrado = texto(sellar(candado(), una)) + "." + texto(cifrar(una, datos));
                } else {
                    cerrado = texto(cifrar(llaveEquipo(), datos));
                }
                if (!caja().edit().putString(nombre(clave, protegido), cerrado).commit()) throw new IllegalStateException("sin espacio");
                call.resolve();
            } catch (Exception e) {
                call.reject("No se pudo guardar (" + e.getClass().getSimpleName() + ")", "fallo");
            }
        });
    }

    @PluginMethod
    public void leer(PluginCall call) {
        String clave = call.getString("clave", "");
        cola.execute(() -> {
            JSObject r = new JSObject();
            String cerrado = caja().getString(nombre(clave, false), null);
            Object valor = JSObject.NULL;
            if (cerrado != null) {
                try {
                    valor = new String(descifrar(llaveEquipo(), bytes(cerrado)), StandardCharsets.UTF_8);
                } catch (Exception e) {
                    caja().edit().remove(nombre(clave, false)).commit(); // la llave del chip ya no la abre
                }
            }
            r.put("valor", valor);
            call.resolve(r);
        });
    }

    /** Pide la huella una sola vez y, si el teléfono la reconoce, entrega todo lo protegido. */
    @PluginMethod
    public void leerProtegido(PluginCall call) {
        List<String> claves;
        try {
            claves = call.getArray("claves", new JSArray()).toList();
        } catch (org.json.JSONException e) {
            call.reject("Faltan datos", "fallo");
            return;
        }
        cola.execute(() -> {
            Cipher abre = null;
            try {
                PrivateKey huella = (PrivateKey) chip().getKey(HUELLA, null);
                if (huella != null && caja().contains(PRIVADA)) {
                    abre = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                    abre.init(Cipher.DECRYPT_MODE, huella, OAEP);
                }
            } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException e) {
                abre = null; // cambiaron las huellas del teléfono
            } catch (Exception e) {
                call.reject("No se pudo preparar", "fallo");
                return;
            }
            if (abre == null) {
                olvidarProtegido();
                entregar(call, new JSObject());
                return;
            }
            Cipher listo = abre;
            getActivity().runOnUiThread(() -> preguntar(call, claves, listo));
        });
    }

    private void preguntar(PluginCall call, List<String> claves, Cipher abre) {
        BiometricPrompt ventana = new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult r) {
                cola.execute(() -> {
                    try {
                        BiometricPrompt.CryptoObject o = r.getCryptoObject();
                        if (o == null || o.getCipher() == null) throw new IllegalStateException();
                        SecretKey llave = new SecretKeySpec(o.getCipher().doFinal(bytes(caja().getString(LLAVE, ""))), "AES");
                        PrivateKey privada = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(descifrar(llave, bytes(caja().getString(PRIVADA, "")))));
                        JSObject valores = new JSObject();
                        for (String clave : claves) {
                            String cerrado = caja().getString(nombre(clave, true), null);
                            if (cerrado == null) continue;
                            String[] p = cerrado.split("\\.");
                            Cipher c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
                            c.init(Cipher.DECRYPT_MODE, privada, OAEP);
                            valores.put(clave, new String(descifrar(new SecretKeySpec(c.doFinal(bytes(p[0])), "AES"), bytes(p[1])), StandardCharsets.UTF_8));
                        }
                        entregar(call, valores);
                    } catch (Exception e) {
                        call.reject("No se pudo leer (" + e.getClass().getSimpleName() + ")", "fallo");
                    }
                });
            }

            @Override
            public void onAuthenticationError(int codigo, @NonNull CharSequence texto) {
                call.reject("No se reconoció", motivo(codigo));
            }
        });
        try {
            ventana.authenticate(new BiometricPrompt.PromptInfo.Builder()
                .setTitle("Entra a tu cuenta de FINAMEC")
                .setNegativeButtonText("Cancelar") // «Usar contraseña» lo ofrece la pantalla.
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setConfirmationRequired(false)
                .build(), new BiometricPrompt.CryptoObject(abre));
        } catch (Exception e) {
            call.reject("No se pudo preguntar", "fallo");
        }
    }

    @PluginMethod
    public void borrar(PluginCall call) {
        String clave = call.getString("clave", "");
        boolean protegido = Boolean.TRUE.equals(call.getBoolean("protegido", false));
        cola.execute(() -> {
            if (caja().edit().remove(nombre(clave, protegido)).commit()) call.resolve();
            else call.reject("No se pudo borrar", "fallo");
        });
    }

    private static void entregar(PluginCall call, JSObject valores) {
        JSObject r = new JSObject();
        r.put("valores", valores);
        call.resolve(r);
    }

    private static String motivo(int codigo) {
        switch (codigo) {
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
            case BiometricPrompt.ERROR_CANCELED:
            case BiometricPrompt.ERROR_TIMEOUT: return "cancelada";
            case BiometricPrompt.ERROR_LOCKOUT:
            case BiometricPrompt.ERROR_LOCKOUT_PERMANENT: return "bloqueada";
            case BiometricPrompt.ERROR_NO_BIOMETRICS:
            case BiometricPrompt.ERROR_HW_NOT_PRESENT:
            case BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL: return "sin_registrar";
            default: return "fallo";
        }
    }

    // ── Llaves ──

    private static KeyStore chip() throws Exception {
        KeyStore k = KeyStore.getInstance(CHIP);
        k.load(null);
        return k;
    }

    private SecretKey llaveEquipo() throws Exception {
        SecretKey ya = (SecretKey) chip().getKey(EQUIPO, null);
        if (ya != null) return ya;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, CHIP);
        g.init(new KeyGenParameterSpec.Builder(EQUIPO, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }

    /** La llave pública con la que se cierra lo protegido. La primera vez, o si cambiaron las huellas, hace un candado nuevo. */
    private PublicKey candado() throws Exception {
        String ya = caja().getString(PUBLICA, null);
        if (ya != null && sirveHuella()) return publica(bytes(ya));
        olvidarProtegido();
        KeyPairGenerator g = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, CHIP);
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(HUELLA, KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true);
        if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        g.initialize(b.build());
        PublicKey huella = publica(g.generateKeyPair().getPublic().getEncoded());

        KeyPairGenerator suelta = KeyPairGenerator.getInstance("RSA");
        suelta.initialize(2048);
        KeyPair par = suelta.generateKeyPair();
        SecretKey llave = nuevaLlave();
        boolean guardado = caja().edit()
            .putString(LLAVE, texto(sellar(huella, llave)))
            .putString(PRIVADA, texto(cifrar(llave, par.getPrivate().getEncoded())))
            .putString(PUBLICA, texto(par.getPublic().getEncoded())).commit();
        if (!guardado) throw new IllegalStateException("sin espacio");
        return par.getPublic();
    }

    private static boolean sirveHuella() throws Exception {
        try {
            PrivateKey k = (PrivateKey) chip().getKey(HUELLA, null);
            if (k == null) return false;
            Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding").init(Cipher.DECRYPT_MODE, k, OAEP);
            return true;
        } catch (KeyPermanentlyInvalidatedException | UnrecoverableKeyException e) {
            return false;
        }
    }

    private void olvidarProtegido() {
        SharedPreferences.Editor e = caja().edit().remove(PUBLICA).remove(PRIVADA).remove(LLAVE);
        for (String k : caja().getAll().keySet()) if (k.startsWith("p.")) e.remove(k);
        e.commit();
        try { chip().deleteEntry(HUELLA); } catch (Exception ignorada) { /* no existía */ }
    }

    // ── Cifrado ──

    private static SecretKey nuevaLlave() throws Exception {
        byte[] b = new byte[32];
        new SecureRandom().nextBytes(b);
        return new SecretKeySpec(b, "AES");
    }

    private static PublicKey publica(byte[] b) throws Exception {
        return KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(b));
    }

    private static byte[] sellar(PublicKey con, SecretKey llave) throws Exception {
        Cipher c = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
        c.init(Cipher.ENCRYPT_MODE, con, OAEP);
        return c.doFinal(llave.getEncoded());
    }

    private static byte[] cifrar(SecretKey k, byte[] datos) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, k);
        byte[] iv = c.getIV(), x = c.doFinal(datos);
        return ByteBuffer.allocate(12 + x.length).put(iv).put(x).array();
    }

    private static byte[] descifrar(SecretKey k, byte[] d) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, k, new GCMParameterSpec(128, d, 0, 12));
        return c.doFinal(d, 12, d.length - 12);
    }

    private static String texto(byte[] b) {
        return Base64.encodeToString(b, Base64.NO_WRAP);
    }

    private static byte[] bytes(String t) {
        return Base64.decode(t, Base64.NO_WRAP);
    }
}
