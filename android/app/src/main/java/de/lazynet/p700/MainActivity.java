package de.lazynet.p700;

import android.Manifest;
import android.app.*;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import androidx.webkit.WebViewAssetLoader;
import java.io.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

/**
 * Offline shared editor. Only packaged assets can access the native BLE
 * bridge.
 */
public final class MainActivity extends Activity {
  private static final UUID
      SERVICE = UUID.fromString("6f4b7000-8e3b-4c89-a301-7a2bd7000001"),
      CONTROL = UUID.fromString("6f4b7001-8e3b-4c89-a301-7a2bd7000001"),
      DATA = UUID.fromString("6f4b7002-8e3b-4c89-a301-7a2bd7000001"),
      CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
  private final Handler main = new Handler(Looper.getMainLooper());
  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private final Map<String, CompletableFuture<JSONObject>> responses =
      new ConcurrentHashMap<>();
  private final BlockingQueue<Integer> writes = new ArrayBlockingQueue<>(8);
  private final ByteArrayOutputStream incoming = new ByteArrayOutputStream();
  private final List<BluetoothDevice> found = new ArrayList<>();
  private final List<String> deviceNames = new ArrayList<>();
  private WebView web;
  private CredentialStore credentials;
  private BluetoothAdapter adapter;
  private volatile BluetoothGatt gatt;
  private volatile BluetoothGattCharacteristic control, data;
  private volatile int mtu = 23;
  private volatile boolean ready = false;
  private String connectId, exportId, exportText;
  private BluetoothDevice chosen;
  private ScanCallback scanner;
  private AlertDialog picker;
  private ValueCallback<Uri[]> files;
  private boolean receiverRegistered = false;
  private final BroadcastReceiver bondReceiver = new BroadcastReceiver() {
    @Override
    public void onReceive(Context c, Intent intent) {
      BluetoothDevice d =
          intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
      if (chosen == null || d == null ||
          !chosen.getAddress().equals(d.getAddress()))
        return;
      int state = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE,
                                     BluetoothDevice.BOND_NONE);
      if (state == BluetoothDevice.BOND_BONDED)
        connectGatt(chosen);
      else if (state == BluetoothDevice.BOND_NONE)
        connectFailure("Kopplung abgebrochen. BOOT am ESP zwei Sekunden "
                       + "halten und erneut versuchen.");
    }
  };
  @Override
  public void onCreate(Bundle saved) {
    super.onCreate(saved);
    credentials = new CredentialStore(this);
    adapter =
        ((BluetoothManager)getSystemService(BLUETOOTH_SERVICE)).getAdapter();
    web = new WebView(this);
    setContentView(web);
    web.setBackgroundColor(0xff0b0e0e);
    // Back/IME dismissal keeps the textarea focused. Report actual IME visibility.
    web.getViewTreeObserver().addOnGlobalLayoutListener(this::reportKeyboard);

    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(true);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    WebViewAssetLoader loader =
        new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/",
                            new WebViewAssetLoader.AssetsPathHandler(this))
            .build();
    web.setWebViewClient(new WebViewClient() {
      @Override
      public void onPageFinished(WebView v, String url) {
        reportKeyboard();
      }
      @Override
      public WebResourceResponse shouldInterceptRequest(WebView v,
                                                        WebResourceRequest r) {
        WebResourceResponse asset = loader.shouldInterceptRequest(r.getUrl());
        if (asset != null)
          return asset;
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                                       Collections.emptyMap(),
                                       new ByteArrayInputStream(new byte[0]));
      }
      @Override
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        return !r.getUrl().toString().startsWith(
            "https://appassets.androidplatform.net/assets/editor/");
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override
      public boolean onJsConfirm(WebView v, String url, String message,
                                 JsResult result) {
        new AlertDialog.Builder(MainActivity.this)
            .setMessage(message)
            .setPositiveButton("OK", (d, w) -> result.confirm())
            .setNegativeButton("Abbrechen", (d, w) -> result.cancel())
            .setOnCancelListener(d -> result.cancel())
            .show();
        return true;
      }
      @Override
      public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb,
                                       FileChooserParams params) {
        if (files != null)
          files.onReceiveValue(null);
        files = cb;
        try {
          Intent i = params.createIntent();
          i.addCategory(Intent.CATEGORY_OPENABLE);
          startActivityForResult(i, 20);
        } catch (Exception e) {
          files.onReceiveValue(null);
          files = null;
          return false;
        }
        return true;
      }
    });
    web.addJavascriptInterface(new Bridge(), "P700Native");
    web.loadUrl(
        "https://appassets.androidplatform.net/assets/editor/index.html");
    IntentFilter filter =
        new IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED);
    if (Build.VERSION.SDK_INT >= 33)
      registerReceiver(bondReceiver, filter, Context.RECEIVER_EXPORTED);
    else
      registerReceiver(bondReceiver, filter);
    receiverRegistered = true;
  }
  private void reportKeyboard() {
    if (web == null || isDestroyed()) return;
    boolean visible;
    if (Build.VERSION.SDK_INT >= 30 && web.getRootWindowInsets() != null) {
      visible = web.getRootWindowInsets().isVisible(android.view.WindowInsets.Type.ime());
    } else {
      android.graphics.Rect frame = new android.graphics.Rect();
      web.getWindowVisibleDisplayFrame(frame);
      visible = web.getRootView().getHeight() - frame.bottom >
          100 * getResources().getDisplayMetrics().density;
    }
    web.evaluateJavascript("window.nativeKeyboardChanged && window.nativeKeyboardChanged(" + visible + ")", null);
  }
  private JSONObject failure(String text) {
    JSONObject o = new JSONObject();
    try {
      o.put("ok", false);
      o.put("error", text);
    } catch (JSONException ignored) {
    }
    return o;
  }
  private JSONObject ok() {
    JSONObject o = new JSONObject();
    try {
      o.put("ok", true);
    } catch (JSONException ignored) {
    }
    return o;
  }
  private void reply(String id, JSONObject object) {
    if (id == null)
      return;
    main.post(() -> {
      if (!isDestroyed())
        web.evaluateJavascript("window.nativeReply(" + JSONObject.quote(id) +
                                   "," + object.toString() + ")",
                               null);
    });
  }
  private void disconnected(String reason) {
    ready = false;
    for (var f : responses.values())
      f.completeExceptionally(new IOException(reason));
    responses.clear();
    writes.offer(-1);
    main.post(() -> {
      if (!isDestroyed())
        web.evaluateJavascript(
            "window.nativeConnection(" + JSONObject.quote(reason) + ")", null);
    });
  }
  public final class Bridge {
    @JavascriptInterface
    public void request(String id, String path, String json) {
      if (id.length() > 32 || path.length() > 128 ||
          json.length() > (path.equals("/native/export") ? 3000000 : 220000)) {
        reply(id, failure("Anfrage zu groß"));
        return;
      }
      if (path.equals("/native/connect-last")) {
        main.post(() -> connectLast(id));
        return;
      }
      if (path.equals("/native/connect")) {
        main.post(() -> {
          if (connectId != null) {
            reply(id, failure("Verbindung läuft bereits"));
            return;
          }
          connectId = id;
          beginConnect();
        });
        return;
      }
      if (path.equals("/native/export")) {
        main.post(() -> {
          try {
            if (exportId != null)
              throw new IOException("Export läuft bereits");
            JSONObject b = new JSONObject(json).getJSONObject("body");
            exportId = id;
            exportText = b.getString("text");
            Intent intent =
                new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("p700-mcp.pem".equals(b.optString("name"))
                                 ? "application/x-pem-file" : "application/json")
                    .putExtra(Intent.EXTRA_TITLE,
                              b.optString("name", "p700-etikett.json"));
            startActivityForResult(intent, 21);
          } catch (Exception e) {
            reply(id, failure(e.getMessage()));
            exportId = null;
            exportText = null;
          }
        });
        return;
      }
      executor.execute(() -> {
        try {
          if (path.equals("/native/forget-passwords")) {
            credentials.clear();
            reply(id, ok());
            return;
          }
          if (!ready || gatt == null)
            throw new IOException("Kein ESP über Bluetooth verbunden");
          JSONObject payload = new JSONObject(json),
                     body = payload.optJSONObject("body");
          if (path.equals("/native/raster")) {
            byte[] raster = android.util.Base64.decode(
                body.getString("base64"), android.util.Base64.DEFAULT);
            int base = body.getInt("offset");
            for (int offset = 0; offset < raster.length;) {
              int n = Math.min(Math.min(mtu - 7, 240), raster.length - offset);
              byte[] packet = ByteBuffer.allocate(n + 4)
                                  .order(ByteOrder.LITTLE_ENDIAN)
                                  .putInt(base + offset)
                                  .put(raster, offset, n)
                                  .array();
              write(data, packet);
              offset += n;
            }
            reply(id, ok());
            return;
          }
          String rpcPath = path;
          String device = gatt.getDevice().getAddress();
          boolean savedLogin = path.equals("/native/login-saved");
          boolean remember = body != null && body.optBoolean("remember_password", false);
          if (savedLogin) {
            String password = credentials.load(device);
            if (password == null) {
              reply(id, ok().put("saved", false));
              return;
            }
            rpcPath = "/api/login";
            body = new JSONObject().put("password", password);
          }
          if (body != null) body.remove("remember_password");
          if (!rpcPath.startsWith("/api/"))
            throw new IOException("Unbekannte Anfrage");
          JSONObject request =
              new JSONObject()
                  .put("id", id)
                  .put("path", rpcPath)
                  .put("token", payload.optString("token", ""))
                  .put("body", body == null ? new JSONObject() : body);
          byte[] bytes =
              (request.toString() + "\n").getBytes(StandardCharsets.UTF_8);
          if (bytes.length > 8192)
            throw new IOException("Anfrage zu groß");
          CompletableFuture<JSONObject> result = new CompletableFuture<>();
          responses.put(id, result);
          try {
            for (int offset = 0; offset < bytes.length;) {
              int n = Math.min(Math.min(mtu - 3, 244), bytes.length - offset);
              write(control, Arrays.copyOfRange(bytes, offset, offset + n));
              offset += n;
            }
            JSONObject response = result.get(30, TimeUnit.SECONDS);
            try {
              if (savedLogin && !response.optBoolean("ok", false)) {
                credentials.remove(device);
              } else if (rpcPath.equals("/api/login") && response.optBoolean("ok", false)) {
                if (!savedLogin) {
                  if (remember) credentials.save(device, body.getString("password"));
                  else credentials.remove(device);
                }
                response.put("saved", savedLogin || remember);
              } else if (rpcPath.equals("/api/config") && response.optBoolean("ok", false)
                         && body != null && !body.optString("password", "").isEmpty()) {
                credentials.remove(device);
              }
            } catch (Exception storageError) {
              response.put("credential_warning", "Passwortspeicher nicht verfügbar. Bitte erneut anmelden.");
            }
            reply(id, response);
          } finally {
            responses.remove(id);
          }
        } catch (Exception e) {
          reply(id, failure(e.getMessage() == null
                                ? "Bluetooth-Übertragung fehlgeschlagen"
                                : e.getMessage()));
        }
      });
    }
  }
  private void write(BluetoothGattCharacteristic c, byte[] bytes)
      throws Exception {
    if (Build.VERSION.SDK_INT >= 31 &&
        checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) !=
            PackageManager.PERMISSION_GRANTED)
      throw new SecurityException("Bluetooth-Berechtigung fehlt");
    BluetoothGatt current = gatt;
    if (!ready || current == null || c == null)
      throw new IOException("Verbindung getrennt");
    writes.clear();
    boolean started;
    if (Build.VERSION.SDK_INT >= 33)
      started = current.writeCharacteristic(
                    c, bytes, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) ==
                BluetoothStatusCodes.SUCCESS;
    else {
      c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);
      c.setValue(bytes);
      started = current.writeCharacteristic(c);
    }
    if (!started)
      throw new IOException("Bluetooth ist beschäftigt");
    Integer state = writes.poll(10, TimeUnit.SECONDS);
    if (state == null || state != BluetoothGatt.GATT_SUCCESS)
      throw new IOException("Bluetooth-Datenblock nicht bestätigt");
  }
  private void connectLast(String id) {
    if (connectId != null) {
      reply(id, failure("Verbindung läuft bereits"));
      return;
    }
    String address = getSharedPreferences("connection", MODE_PRIVATE)
                         .getString("last_device", "");
    if (address.isEmpty()) {
      JSONObject result = ok();
      try { result.put("connected", false); } catch (JSONException ignored) {}
      reply(id, result);
      return;
    }
    if (Build.VERSION.SDK_INT >= 31 &&
        checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
      reply(id, failure("Bluetooth-Berechtigung fehlt. Bitte den ESP manuell auswählen."));
      return;
    }
    if (adapter == null || !adapter.isEnabled()) {
      reply(id, failure("Bluetooth ist ausgeschaltet. Zum Verbinden Bluetooth einschalten."));
      return;
    }
    try {
      chosen = adapter.getRemoteDevice(address);
      if (chosen.getBondState() != BluetoothDevice.BOND_BONDED) {
        reply(id, failure("Kopplung zum letzten ESP fehlt. Bitte den ESP manuell auswählen."));
        return;
      }
      if (ready && gatt != null && gatt.getDevice().getAddress().equals(address)) {
        reply(id, ok());
        return;
      }
      connectId = id;
      connectGatt(chosen);
      main.postDelayed(() -> {
        if (id.equals(connectId))
          connectFailure("Letzter ESP nicht erreichbar. Du kannst weiter gestalten oder einen ESP auswählen.");
      }, 15000);
    } catch (IllegalArgumentException | SecurityException e) {
      connectId = id;
      connectFailure("Letzten ESP bitte erneut manuell auswählen.");
    }
  }
  private void closeGatt() {
    BluetoothGatt previous = gatt;
    gatt = null;
    ready = false;
    control = null;
    data = null;
    if (previous != null) {
      try { previous.disconnect(); } catch (SecurityException ignored) {}
      try { previous.close(); } catch (SecurityException ignored) {}
    }
  }
  private void beginConnect() {
    String[] perms =
        Build.VERSION.SDK_INT >= 31
            ? new String[] {Manifest.permission.BLUETOOTH_SCAN,
                            Manifest.permission.BLUETOOTH_CONNECT}
            : new String[] {Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION};
    for (String p : perms)
      if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
        requestPermissions(perms, 10);
        return;
      }
    if (adapter == null) {
      connectFailure("Dieses Gerät unterstützt Bluetooth nicht");
      return;
    }
    if (!adapter.isEnabled()) {
      startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE),
                             11);
      return;
    }
    found.clear();
    deviceNames.clear();
    android.widget.ArrayAdapter<String> list =
        new android.widget.ArrayAdapter<>(
            this, android.R.layout.simple_list_item_1, deviceNames);
    android.widget.LinearLayout scanTitle = new android.widget.LinearLayout(this);
    scanTitle.setGravity(android.view.Gravity.CENTER_VERTICAL);
    int padding = (int) (20 * getResources().getDisplayMetrics().density);
    scanTitle.setPadding(padding, padding, padding, padding / 2);
    android.widget.ProgressBar scanProgress = new android.widget.ProgressBar(this);
    scanTitle.addView(scanProgress, new android.widget.LinearLayout.LayoutParams(padding * 2, padding * 2));
    android.widget.TextView scanText = new android.widget.TextView(this);
    scanText.setText(R.string.bluetooth_search);
    scanText.setPadding(padding, 0, 0, 0);
    scanTitle.addView(scanText);
    picker =
        new AlertDialog.Builder(this)
            .setCustomTitle(scanTitle)
            .setAdapter(
                list,
                (d, which) -> {
                  stopScan();
                  chosen = found.get(which);
                  if (chosen.getBondState() == BluetoothDevice.BOND_NONE) {
                    if (!chosen.createBond())
                      connectFailure("Kopplung konnte nicht gestartet werden");
                  } else
                    connectGatt(chosen);
                })
            .setNegativeButton("Abbrechen",
                               (d, w) -> {
                                 stopScan();
                                 connectFailure("Geräteauswahl abgebrochen");
                               })
            .setOnCancelListener(d -> {
              stopScan();
              connectFailure("Geräteauswahl abgebrochen");
            })
            .show();
    scanner = new ScanCallback() {
      @Override
      public void onScanResult(int type, ScanResult result) {
        main.post(() -> {
          if (Build.VERSION.SDK_INT >= 31 &&
              checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) !=
                  PackageManager.PERMISSION_GRANTED)
            return;
          BluetoothDevice d = result.getDevice();
          if (!found.contains(d)) {
            found.add(d);
            String name = result.getScanRecord() != null
                              ? result.getScanRecord().getDeviceName()
                              : d.getName();
            deviceNames.add((name == null ? "P700 Server" : name) + " · " +
                            d.getAddress());
            list.notifyDataSetChanged();
          }
        });
      }
      @Override
      public void onScanFailed(int code) {
        main.post(
            () -> connectFailure("Bluetooth-Suche fehlgeschlagen: " + code));
      }
    };
    adapter.getBluetoothLeScanner().startScan(
        Collections.singletonList(new ScanFilter.Builder()
                                      .setServiceUuid(new ParcelUuid(SERVICE))
                                      .build()),
        new ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build(),
        scanner);
    String attempt = connectId;
    main.postDelayed(() -> {
      if (attempt.equals(connectId)) {
        stopScan();
        connectFailure("Kein ESP verbunden. ESP einschalten oder BOOT "
                       + "zwei Sekunden halten.");
      }
    }, 40000);
  }
  private void stopScan() {
    if (Build.VERSION.SDK_INT >= 31 &&
        checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) !=
            PackageManager.PERMISSION_GRANTED) {
      scanner = null;
      return;
    }

    if (scanner != null && adapter != null && adapter.isEnabled()) {
      adapter.getBluetoothLeScanner().stopScan(scanner);
      scanner = null;
    }
  }
  private void connectFailure(String text) {
    stopScan();
    if (picker != null)
      picker.dismiss();
    closeGatt();
    reply(connectId, failure(text));
    connectId = null;
  }
  private void connectGatt(BluetoothDevice d) {
    if (connectId == null) return;
    if (Build.VERSION.SDK_INT >= 31 &&
        checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) !=
            PackageManager.PERMISSION_GRANTED) {
      connectFailure("Bluetooth-Berechtigung fehlt");
      return;
    }

    closeGatt();
    mtu = 23;
    incoming.reset();
    gatt = d.connectGatt(this, false, callback, BluetoothDevice.TRANSPORT_LE);
  }
  private final BluetoothGattCallback callback = new BluetoothGattCallback() {
    @Override
    public void onConnectionStateChange(BluetoothGatt g, int status,
                                        int state) {
      if (Build.VERSION.SDK_INT >= 31 &&
          checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) !=
              PackageManager.PERMISSION_GRANTED) {
        disconnected("Bluetooth-Berechtigung fehlt");
        return;
      }

      if (g != gatt)
        return;
      if (status == BluetoothGatt.GATT_SUCCESS &&
          state == BluetoothProfile.STATE_CONNECTED) {
        g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH);
        if (!g.requestMtu(247))
          g.discoverServices();
      } else if (state == BluetoothProfile.STATE_DISCONNECTED) {
        disconnected("Bluetooth-Verbindung getrennt");
        main.post(() -> {
          if (connectId != null)
            connectFailure("Bluetooth-Verbindung fehlgeschlagen");
        });
      }
    }
    @Override
    public void onMtuChanged(BluetoothGatt g, int value, int status) {
      if (Build.VERSION.SDK_INT >= 31 &&
          checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) !=
              PackageManager.PERMISSION_GRANTED) {
        disconnected("Bluetooth-Berechtigung fehlt");
        return;
      }

      if (g != gatt)
        return;
      if (status == BluetoothGatt.GATT_SUCCESS)
        mtu = value;
      g.discoverServices();
    }
    @Override
    public void onServicesDiscovered(BluetoothGatt g, int status) {
      if (Build.VERSION.SDK_INT >= 31 &&
          checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) !=
              PackageManager.PERMISSION_GRANTED) {
        disconnected("Bluetooth-Berechtigung fehlt");
        return;
      }

      if (g != gatt)
        return;
      BluetoothGattService service = g.getService(SERVICE);
      if (status != BluetoothGatt.GATT_SUCCESS || service == null) {
        main.post(() -> connectFailure("P700-Dienst nicht gefunden"));
        return;
      }
      control = service.getCharacteristic(CONTROL);
      data = service.getCharacteristic(DATA);
      if (control == null || data == null ||
          !g.setCharacteristicNotification(control, true)) {
        main.post(() -> connectFailure("P700-Schnittstelle unvollständig"));
        return;
      }
      BluetoothGattDescriptor descriptor = control.getDescriptor(CCCD);
      if (descriptor == null) {
        main.post(() -> connectFailure("Statuskanal fehlt"));
        return;
      }
      boolean started;
      if (Build.VERSION.SDK_INT >= 33)
        started = g.writeDescriptor(
                      descriptor,
                      BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ==
                  BluetoothStatusCodes.SUCCESS;
      else {
        descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
        started = g.writeDescriptor(descriptor);
      }
      if (!started)
        main.post(
            () -> connectFailure("Statuskanal konnte nicht aktiviert werden"));
    }
    @Override
    public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor d,
                                  int status) {
      if (g != gatt)
        return;
      if (status == BluetoothGatt.GATT_SUCCESS) {
        main.post(() -> {
          if (g != gatt || connectId == null) return;
          if (Build.VERSION.SDK_INT >= 31 &&
              checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
            connectFailure("Bluetooth-Berechtigung fehlt");
            return;
          }
          ready = true;
          getSharedPreferences("connection", MODE_PRIVATE).edit()
              .putString("last_device", g.getDevice().getAddress()).apply();
          reply(connectId, ok());
          connectId = null;
        });
      } else
        main.post(() -> connectFailure("Bluetooth-Statuskanal abgewiesen"));
    }
    @Override
    public void onCharacteristicWrite(
        BluetoothGatt g, BluetoothGattCharacteristic c, int status) {
      if (g == gatt)
        writes.offer(status);
    }
    @Override
    public void onCharacteristicChanged(
        BluetoothGatt g, BluetoothGattCharacteristic c, byte[] bytes) {
      if (g == gatt)
        received(bytes);
    }
    @Override
    public void onCharacteristicChanged(BluetoothGatt g,
                                        BluetoothGattCharacteristic c) {
      if (g == gatt)
        received(c.getValue());
    }
  };
  private synchronized void received(byte[] bytes) {
    for (byte b : bytes) {
      if (b == '\n') {
        try {
          JSONObject result =
              new JSONObject(incoming.toString(StandardCharsets.UTF_8.name()));
          CompletableFuture<JSONObject> f =
              responses.get(result.getString("id"));
          if (f != null)
            f.complete(result.getJSONObject("result"));
        } catch (Exception ignored) {
        }
        incoming.reset();
      } else {
        if (incoming.size() > 32768) {
          incoming.reset();
          disconnected("Bluetooth-Antwort zu groß");
          return;
        }
        incoming.write(b);
      }
    }
  }
  @Override
  public void onRequestPermissionsResult(int code, String[] perms,
                                         int[] results) {
    super.onRequestPermissionsResult(code, perms, results);
    if (code == 10) {
      for (int r : results)
        if (r != PackageManager.PERMISSION_GRANTED) {
          connectFailure("Berechtigung für Bluetooth-Geräte benötigt");
          return;
        }
      beginConnect();
    }
  }
  @Override
  public void onActivityResult(int request, int result, Intent data) {
    super.onActivityResult(request, result, data);
    if (request == 11) {
      if (result == RESULT_OK)
        beginConnect();
      else
        connectFailure("Bluetooth ist ausgeschaltet");
    } else if (request == 20 && files != null) {
      files.onReceiveValue(
          WebChromeClient.FileChooserParams.parseResult(result, data));
      files = null;
    } else if (request == 21) {
      try {
        if (result != RESULT_OK || data == null)
          throw new IOException("Export abgebrochen");
        try (OutputStream out =
                 getContentResolver().openOutputStream(data.getData())) {
          out.write(exportText.getBytes(StandardCharsets.UTF_8));
        }
        reply(exportId, ok());
      } catch (Exception e) {
        reply(exportId, failure(e.getMessage()));
      } finally {
        exportId = null;
        exportText = null;
      }
    }
  }
  @Override
  protected void onResume() {
    super.onResume();
    if (web != null)
      web.evaluateJavascript("window.nativeResume && window.nativeResume()", null);
  }
  @Override
  public void onBackPressed() {
    web.evaluateJavascript(
        "document.querySelector('[data-view=editor]').click()", null);
  }
  @Override
  public void onDestroy() {
    stopScan();
    if (gatt != null) {
      try {
        gatt.disconnect();
        gatt.close();
      } catch (SecurityException ignored) {
      }
      gatt = null;
    }
    if (receiverRegistered)
      unregisterReceiver(bondReceiver);
    executor.shutdownNow();
    if (files != null)
      files.onReceiveValue(null);
    web.removeJavascriptInterface("P700Native");
    web.destroy();
    super.onDestroy();
  }
}
