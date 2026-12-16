package com.rlg55555.haven1;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * In-app updates (the game's "Update now" button).
 *
 * The game (src/ui/updates.ts) asks GitHub for the newest build, then calls
 * downloadAndInstall(). This downloads the APK into the app's cache and opens
 * Android's own "Do you want to update this app?" screen. Nothing installs silently.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    /** This app's build number (versionCode, set from the GitHub build number). */
    @PluginMethod
    public void info(PluginCall call) {
        JSObject out = new JSObject();
        try {
            Context ctx = getContext();
            PackageInfo p = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode;
            out.put("build", code);
            out.put("versionName", p.versionName);
        } catch (Exception e) {
            out.put("build", 0);
        }
        out.put("canInstall", canInstall());
        call.resolve(out);
    }

    /** Fetches a web page as text (used to read GitHub's "latest release" info). */
    @PluginMethod
    public void getText(PluginCall call) {
        String url = call.getString("url");
        if (url == null) { call.reject("No url"); return; }
        getBridge().execute(() -> {
            try {
                HttpURLConnection c = open(url, "application/vnd.github+json");
                int status = c.getResponseCode();
                InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] b = new byte[8192];
                int n;
                while (in != null && (n = in.read(b)) > 0) buf.write(b, 0, n);
                JSObject out = new JSObject();
                out.put("status", status);
                out.put("text", new String(buf.toByteArray(), StandardCharsets.UTF_8));
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Could not reach GitHub: " + e.getMessage());
            }
        });
    }

    /** Opens the "Install unknown apps" switch for this game (Android asks once). */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Downloads the APK (reporting "progress" events), then opens Android's installer. */
    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url");
        if (url == null) { call.reject("No url"); return; }
        getBridge().execute(() -> {
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                dir.mkdirs();
                File apk = new File(dir, "haven-1-update.apk");
                HttpURLConnection c = open(url, null);
                int status = c.getResponseCode();
                if (status >= 400) throw new Exception("download failed (" + status + ")");
                long total = c.getContentLengthLong();
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    byte[] b = new byte[64 * 1024];
                    long done = 0;
                    int n, lastPct = -1;
                    while ((n = in.read(b)) > 0) {
                        out.write(b, 0, n);
                        done += n;
                        int pct = total > 0 ? (int) (done * 100 / total) : -1;
                        if (pct != lastPct) {
                            lastPct = pct;
                            JSObject ev = new JSObject();
                            ev.put("pct", pct);
                            ev.put("bytes", done);
                            notifyListeners("progress", ev);
                        }
                    }
                }
                launchInstaller(apk);
                call.resolve();
            } catch (Exception e) {
                call.reject("Update failed: " + e.getMessage());
            }
        });
    }

    /** Opens the installer again for an already-downloaded update. */
    @PluginMethod
    public void reopenInstaller(PluginCall call) {
        File apk = new File(new File(getContext().getCacheDir(), "updates"), "haven-1-update.apk");
        if (!apk.exists()) { call.reject("No downloaded update"); return; }
        launchInstaller(apk);
        call.resolve();
    }

    private void launchInstaller(File apk) {
        Context ctx = getContext();
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".updates", apk);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    /**
     * Opens a connection, following GitHub's redirects to its download servers.
     * All headers must be set here, BEFORE getResponseCode() connects (setting them later crashes).
     */
    private static HttpURLConnection open(String url, String accept) throws Exception {
        String current = url;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection c = (HttpURLConnection) new URL(current).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", "Haven-1-game");
            if (accept != null) c.setRequestProperty("Accept", accept);
            int s = c.getResponseCode();
            if (s == 301 || s == 302 || s == 303 || s == 307 || s == 308) {
                current = new URL(new URL(current), c.getHeaderField("Location")).toString();
                c.disconnect();
                continue;
            }
            return c;
        }
        throw new Exception("too many redirects");
    }
}
