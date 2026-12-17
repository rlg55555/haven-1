package com.rlg55555.haven1;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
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
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;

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

    /**
     * "Report a problem": saves the picture (base64 JPEG) and the details text in the app's
     * cache/reports folder, then opens Android's share menu so you can pick the Claude app.
     */
    @PluginMethod
    public void shareReport(PluginCall call) {
        String image = call.getString("image", "");
        String details = call.getString("details", "");
        String text = call.getString("text", "");
        try {
            Context ctx = getContext();
            File dir = new File(ctx.getCacheDir(), "reports");
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete(); // keep only the newest report
            String stamp = new SimpleDateFormat("yyyy-MM-dd-HHmm", Locale.US).format(new Date());
            String auth = ctx.getPackageName() + ".updates";
            ArrayList<Uri> uris = new ArrayList<>();
            if (image != null && !image.isEmpty()) {
                File jpg = new File(dir, "haven-1-report-" + stamp + ".jpg");
                try (OutputStream o = new FileOutputStream(jpg)) { o.write(Base64.decode(image, Base64.DEFAULT)); }
                uris.add(FileProvider.getUriForFile(ctx, auth, jpg));
            }
            File txt = new File(dir, "haven-1-report-" + stamp + ".txt");
            try (OutputStream o = new FileOutputStream(txt)) { o.write(details.getBytes(StandardCharsets.UTF_8)); }
            uris.add(FileProvider.getUriForFile(ctx, auth, txt));

            Intent send = new Intent(Intent.ACTION_SEND_MULTIPLE);
            send.setType("*/*"); // a picture and a text file
            send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            send.putExtra(Intent.EXTRA_TEXT, text);
            send.putExtra(Intent.EXTRA_SUBJECT, "Haven-1 problem report");
            ClipData clip = ClipData.newUri(ctx.getContentResolver(), "Haven-1 report", uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            send.setClipData(clip);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Send the report to…");
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (getActivity() != null) getActivity().startActivity(chooser);
            else { chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); ctx.startActivity(chooser); }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not share: " + e.getMessage());
        }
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
