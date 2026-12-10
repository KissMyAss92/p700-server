package de.lazynet.p700;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Device-bound encrypted credentials; plaintext never returned to the WebView. */
final class CredentialStore {
  private static final String ALIAS = "p700-device-passwords-v1";
  private final SharedPreferences prefs;
  CredentialStore(Context context) {
    prefs = context.getSharedPreferences("device_credentials", Context.MODE_PRIVATE);
  }
  private SecretKey key() throws Exception {
    KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    store.load(null);
    if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
    KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
    generator.init(new KeyGenParameterSpec.Builder(ALIAS,
        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256).build());
    return generator.generateKey();
  }
  private String id(String device) throws Exception {
    return Base64.encodeToString(MessageDigest.getInstance("SHA-256")
        .digest(device.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
  }
  void save(String device, String password) throws Exception {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(Cipher.ENCRYPT_MODE, key());
    cipher.updateAAD(device.getBytes(StandardCharsets.UTF_8));
    String value = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" +
        Base64.encodeToString(cipher.doFinal(password.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
    if (!prefs.edit().putString(id(device), value).commit())
      throw new IOException("Passwort konnte nicht gespeichert werden");
  }
  String load(String device) throws Exception {
    String value = prefs.getString(id(device), null);
    if (value == null) return null;
    try {
      String[] parts = value.split(":", 2);
      Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
      cipher.init(Cipher.DECRYPT_MODE, key(),
          new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
      cipher.updateAAD(device.getBytes(StandardCharsets.UTF_8));
      return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    } catch (Exception e) {
      remove(device);
      throw new IOException("Gespeichertes Passwort nicht lesbar. Bitte erneut eingeben.");
    }
  }
  void remove(String device) throws Exception {
    if (!prefs.edit().remove(id(device)).commit())
      throw new IOException("Gespeichertes Passwort konnte nicht gelöscht werden");
  }
  void clear() throws Exception {
    if (!prefs.edit().clear().commit())
      throw new IOException("Passwörter konnten nicht gelöscht werden");
  }
}
