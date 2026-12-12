"""Ajusta el proyecto Android generado por Capacitor: permisos, visibilidad de servicios de voz e icono."""
import re, shutil, os, sys
root = sys.argv[1] if len(sys.argv) > 1 else "android"
man = os.path.join(root, "app/src/main/AndroidManifest.xml")
m = open(man, encoding="utf8").read()
perms = ["android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS",
         "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_DATA_SYNC", "android.permission.WAKE_LOCK",
         "android.permission.POST_NOTIFICATIONS", "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", "android.permission.ACCESS_WIFI_STATE", "android.permission.REQUEST_INSTALL_PACKAGES"]
for p in perms:
    if p not in m:
        m = m.replace('<uses-permission android:name="android.permission.INTERNET" />',
                      '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="%s" />' % p)
if "<queries>" not in m:
    m = m.replace("</manifest>", """    <queries>
        <intent><action android:name="android.speech.RecognitionService" /></intent>
        <intent><action android:name="android.intent.action.TTS_SERVICE" /></intent>
        <intent><action android:name="android.media.action.IMAGE_CAPTURE" /></intent>
        <intent><action android:name="android.intent.action.VIEW" /><data android:scheme="https" /></intent>
    </queries>
</manifest>""")
# Compartir → Mesa Lista (PDF del manual o fotos de la caja)
if "android.intent.action.SEND" not in m:
    filtros = """
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/pdf" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/json" />
                <data android:mimeType="application/octet-stream" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="image/*" />
            </intent-filter>
"""
    i = m.index("android.intent.category.LAUNCHER")
    j = m.index("</intent-filter>", i) + len("</intent-filter>")
    m = m[:j] + filtros + m[j:]
# servicio para seguir preparando con el móvil bloqueado
if "SegundoPlanoService" not in m:
    m = m.replace("</application>", """    <service android:name=".SegundoPlanoService" android:exported="false" android:foregroundServiceType="dataSync" />
    </application>""", 1)
# copia en Documentos: Android 10 necesita el almacenamiento «clásico»
if "WRITE_EXTERNAL_STORAGE" not in m:
    m = m.replace("<application", '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />\n    <application', 1)
if "requestLegacyExternalStorage" not in m:
    m = m.replace("<application", '<application android:requestLegacyExternalStorage="true"', 1)
# el servidor del ordenador de casa se llama por http (red local o Tailscale)
if "usesCleartextTraffic" not in m:
    m = m.replace("<application", '<application android:usesCleartextTraffic="true"', 1)
if 'android:hardwareAccelerated' not in m:
    m = m.replace('<application', '<application\n        android:hardwareAccelerated="true"', 1)
open(man, "w", encoding="utf8").write(m)
# código nativo propio (plugin SegundoPlano y MainActivity que lo registra)
jdir = os.path.join(root, "app/src/main/java/com/miguelacg/mesalista")
os.makedirs(jdir, exist_ok=True)
for f in os.listdir("android-src"):
    shutil.copy(os.path.join("android-src", f), os.path.join(jdir, f))
res = os.path.join(root, "app/src/main/res")
for d in os.listdir("android-res"):
    os.makedirs(os.path.join(res, d), exist_ok=True)
    for f in os.listdir(os.path.join("android-res", d)):
        shutil.copy(os.path.join("android-res", d, f), os.path.join(res, d, f))
# nombre visible
sx = os.path.join(res, "values/strings.xml")
s = open(sx, encoding="utf8").read()
s = re.sub(r'<string name="app_name">.*?</string>', '<string name="app_name">Mesa Lista</string>', s)
s = re.sub(r'<string name="title_activity_main">.*?</string>', '<string name="title_activity_main">Mesa Lista</string>', s)
open(sx, "w", encoding="utf8").write(s)
# versión
bg = os.path.join(root, "app/build.gradle")
g = open(bg, encoding="utf8").read()
run = os.environ.get("GITHUB_RUN_NUMBER", "1")
g = re.sub(r"versionCode \d+", "versionCode " + run, g)
g = re.sub(r'versionName "[^"]*"', 'versionName "1.0.' + run + '"', g)
open(bg, "w", encoding="utf8").write(g)
print("Android parcheado")
