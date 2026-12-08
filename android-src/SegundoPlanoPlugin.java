package com.miguelacg.mesalista;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SegundoPlano")
public class SegundoPlanoPlugin extends Plugin {

    @Override
    public void load() {
        // que el motor de la web no se congele cuando la app no está a la vista
        try {
            if (Build.VERSION.SDK_INT >= 26) getBridge().getWebView().setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        } catch (Exception ignored) {}
    }

    @PluginMethod
    public void iniciar(PluginCall call) {
        Context c = getContext();
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4712);
        }
        Intent i = new Intent(c, SegundoPlanoService.class);
        i.putExtra("titulo", call.getString("titulo", "Preparando tu colección"));
        i.putExtra("texto", call.getString("texto", "Sigo aunque bloquees el móvil."));
        try { ContextCompat.startForegroundService(c, i); call.resolve(); }
        catch (Exception e) { call.reject(e.getMessage()); }
    }

    @PluginMethod
    public void actualizar(PluginCall call) {
        Context c = getContext();
        SegundoPlanoService.canales(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(SegundoPlanoService.ID, SegundoPlanoService.nota(c, call.getString("titulo", "Preparando tu colección"), call.getString("texto", ""), call.getInt("hecho", 0), call.getInt("total", 0)));
        call.resolve();
    }

    @PluginMethod
    public void parar(PluginCall call) {
        getContext().stopService(new Intent(getContext(), SegundoPlanoService.class));
        call.resolve();
    }

    @PluginMethod
    public void avisar(PluginCall call) {
        Context c = getContext();
        SegundoPlanoService.canales(c);
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(4713, new NotificationCompat.Builder(c, SegundoPlanoService.CANAL_FIN)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(call.getString("titulo", "Mesa Lista"))
            .setContentText(call.getString("texto", ""))
            .setStyle(new NotificationCompat.BigTextStyle().bigText(call.getString("texto", "")))
            .setAutoCancel(true)
            .setContentIntent(SegundoPlanoService.abrirApp(c))
            .build());
        call.resolve();
    }

    @PluginMethod
    public void pantalla(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("encendida", true));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
        call.resolve();
    }

    /** Descarga el APK nuevo y abre el instalador de Android (un toque en «Instalar»). */
    @PluginMethod
    public void instalarApk(PluginCall call) {
        final Context c = getContext();
        final String url = call.getString("url");
        if (url == null) { call.reject("Falta la dirección"); return; }
        if (Build.VERSION.SDK_INT >= 26 && !c.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(i);
            } catch (Exception ignored) {}
            JSObject r = new JSObject(); r.put("permiso", false); call.resolve(r); return;
        }
        new Thread(() -> {
            try {
                File f = new File(c.getExternalFilesDir(null), "MesaLista-nueva.apk");
                String u = url; HttpURLConnection con = null;
                for (int k = 0; k < 6; k++) {
                    con = (HttpURLConnection) new URL(u).openConnection();
                    con.setInstanceFollowRedirects(false); con.setConnectTimeout(20000); con.setReadTimeout(60000);
                    con.setRequestProperty("User-Agent", "MesaLista");
                    int st = con.getResponseCode();
                    if (st >= 300 && st < 400) { u = con.getHeaderField("Location"); con.disconnect(); continue; }
                    if (st != 200) throw new Exception("Error " + st + " al descargar");
                    break;
                }
                long total = con.getContentLengthLong(), hecho = 0; int ultimo = -1;
                try (InputStream in = con.getInputStream(); FileOutputStream out = new FileOutputStream(f)) {
                    byte[] buf = new byte[65536]; int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n); hecho += n;
                        int pct = total > 0 ? (int) (hecho * 100 / total) : -1;
                        if (pct != ultimo && pct % 5 == 0) { ultimo = pct; JSObject p = new JSObject(); p.put("pct", pct); notifyListeners("apkProgreso", p); }
                    }
                }
                Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", f);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(i);
                JSObject r = new JSObject(); r.put("permiso", true); call.resolve(r);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "No se pudo descargar");
            }
        }).start();
    }

    @PluginMethod
    public void estado(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        boolean libre = true;
        if (Build.VERSION.SDK_INT >= 23) {
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            libre = pm.isIgnoringBatteryOptimizations(c.getPackageName());
        }
        r.put("sinLimiteBateria", libre);
        r.put("notificaciones", Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
        call.resolve(r);
    }

    @PluginMethod
    public void pedirBateria(PluginCall call) {
        Context c = getContext();
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
        } catch (Exception e) {
            try { Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); c.startActivity(i); } catch (Exception ignored) {}
        }
        call.resolve();
    }
}
