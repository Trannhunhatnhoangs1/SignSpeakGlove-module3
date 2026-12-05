package com.signspeak.glove;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Local Android-only SQLite bridge. No server, no full database in WebView RAM.
 * A single background executor serializes copy/open/query/close.
 */
@CapacitorPlugin(name = "NgramDatabase")
public class NgramDatabasePlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private SQLiteDatabase database;

    @PluginMethod
    public void open(PluginCall call) {
        worker.execute(() -> {
            try {
                if (database != null && database.isOpen()) database.close();
                database = null;
                JSONObject manifest;
                try (InputStream input = getContext().getAssets().open("public/models/model.json")) {
                    java.io.ByteArrayOutputStream text = new java.io.ByteArrayOutputStream();
                    byte[] buffer = new byte[4096];
                    int length;
                    while ((length = input.read(buffer)) != -1) text.write(buffer, 0, length);
                    manifest = new JSONObject(text.toString("UTF-8"));
                }
                String revision = manifest.getString("sha256");
                if (!revision.matches("[0-9a-f]{64}")) throw new Exception("Invalid model manifest");
                if (manifest.getLong("vocab") == 0) {
                    throw new Exception("DB đang rỗng. Đặt DB thật rồi chạy pnpm model:import và android:sync.");
                }
                File directory = new File(getContext().getFilesDir(), "ngram");
                if (!directory.exists() && !directory.mkdirs()) throw new Exception("Cannot create model directory");
                File destination = new File(directory, revision + ".db");
                if (!destination.exists()) {
                    File pending = new File(directory, "pending.db");
                    MessageDigest digest = MessageDigest.getInstance("SHA-256");
                    try (InputStream input = getContext().getAssets().open("public/models/vi_ngram.db");
                         FileOutputStream output = new FileOutputStream(pending)) {
                        byte[] buffer = new byte[65536];
                        int length;
                        while ((length = input.read(buffer)) != -1) {
                            output.write(buffer, 0, length);
                            digest.update(buffer, 0, length);
                        }
                        output.getFD().sync();
                    }
                    StringBuilder hash = new StringBuilder();
                    for (byte value : digest.digest()) hash.append(String.format(Locale.ROOT, "%02x", value & 255));
                    if (!hash.toString().equals(revision)) {
                        pending.delete();
                        throw new Exception("Database checksum mismatch");
                    }
                    // Validate before promoting. Original bundled file is never modified.
                    SQLiteDatabase candidate = SQLiteDatabase.openDatabase(pending.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                    try { validate(candidate); } finally { candidate.close(); }
                    if (!pending.renameTo(destination)) throw new Exception("Cannot install model");
                }
                database = SQLiteDatabase.openDatabase(destination.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                try {
                    validate(database);
                    database.rawQuery("PRAGMA cache_size=-8192", null).close();
                    database.rawQuery("PRAGMA mmap_size=0", null).close();
                } catch (Exception error) {
                    database.close();
                    database = null;
                    throw error;
                }
                // Only clean previous revisions after the new revision opens successfully.
                File[] files = directory.listFiles();
                if (files != null) for (File file : files) {
                    if (!file.equals(destination)) file.delete();
                }
                JSObject result = new JSObject();
                result.put("revision", revision);
                call.resolve(result);
            } catch (Exception error) { call.reject(error.getMessage(), error); }
        });
    }

    private void validate(SQLiteDatabase db) throws Exception {
        try (Cursor cursor = db.rawQuery("SELECT total,vocab FROM model_stats WHERE id=1", null)) {
            if (!cursor.moveToFirst() || cursor.getLong(0) <= 0 || cursor.getLong(1) <= 0)
                throw new Exception("Database rỗng hoặc chưa được chuẩn bị.");
        }
        try (Cursor ignored = db.rawQuery("SELECT word,count FROM unigrams LIMIT 0", null)) {}
        try (Cursor ignored = db.rawQuery("SELECT w1,w2,count FROM bigrams LIMIT 0", null)) {}
        try (Cursor ignored = db.rawQuery("SELECT w1,total FROM context_bigrams LIMIT 0", null)) {}
    }

    @PluginMethod
    public void query(PluginCall call) {
        worker.execute(() -> {
            try {
                if (database == null || !database.isOpen()) throw new Exception("Database not open");
                String sql = call.getString("sql", "");
                // This API is for internal parameterized SELECTs, never arbitrary writes.
                if (!sql.trim().toUpperCase(Locale.ROOT).startsWith("SELECT ") || sql.contains(";"))
                    throw new Exception("Only a single read-only SELECT is allowed");
                JSArray params = call.getArray("params", new JSArray());
                String[] args = new String[params.length()];
                for (int i = 0; i < args.length; i++) args[i] = params.getString(i);
                JSArray rows = new JSArray();
                try (Cursor cursor = database.rawQuery(sql, args)) {
                    while (cursor.moveToNext()) {
                        if (rows.length() >= 32) throw new Exception("Query result too large");
                        JSObject row = new JSObject();
                        for (int i = 0; i < cursor.getColumnCount(); i++) {
                            if (cursor.isNull(i)) row.put(cursor.getColumnName(i), JSONObject.NULL);
                            else if (cursor.getType(i) == Cursor.FIELD_TYPE_INTEGER) row.put(cursor.getColumnName(i), cursor.getLong(i));
                            else if (cursor.getType(i) == Cursor.FIELD_TYPE_FLOAT) row.put(cursor.getColumnName(i), cursor.getDouble(i));
                            else row.put(cursor.getColumnName(i), cursor.getString(i));
                        }
                        rows.put(row);
                    }
                }
                JSObject result = new JSObject();
                result.put("rows", rows);
                call.resolve(result);
            } catch (Exception error) { call.reject(error.getMessage(), error); }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        worker.execute(() -> {
            if (database != null) database.close();
            database = null;
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        worker.execute(() -> {
            if (database != null) database.close();
            database = null;
        });
        worker.shutdown();
    }
}
