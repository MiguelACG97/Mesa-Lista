# Mesa Lista · instalador del servidor para Windows 10 y 11
param([switch]$Quitar)
$ErrorActionPreference = "Stop"
$destino = "C:\MesaListaServidor"
$tarea = "MesaListaServidor"
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path

function Decir($t, $c = "White") { Write-Host $t -ForegroundColor $c }
function Fin($t) { Write-Host ""; Read-Host $t | Out-Null }

# --- hace falta ser administrador ---
$yo = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $yo.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $extra = ""
    if ($Quitar) { $extra = " -Quitar" }
    Start-Process powershell -Verb RunAs -ArgumentList ("-NoProfile -ExecutionPolicy Bypass -File `"" + $MyInvocation.MyCommand.Path + "`"" + $extra)
    exit
}

function Parar-Servidor {
    try { Stop-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue } catch { }
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like "*MesaListaServidor*servidor.js*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# --- quitar ---
if ($Quitar) {
    Decir "Quitando el servidor de Mesa Lista..." Yellow
    Parar-Servidor
    try { Unregister-ScheduledTask -TaskName $tarea -Confirm:$false -ErrorAction SilentlyContinue } catch { }
    try { Remove-NetFirewallRule -DisplayName "Mesa Lista servidor" -ErrorAction SilentlyContinue } catch { }
    Decir "Hecho. La carpeta $destino se queda con tus juegos preparados; bórrala a mano si ya no la quieres." Green
    Fin "Pulsa Intro para cerrar"
    exit
}

try {
    Decir "=== Mesa Lista: servidor para tu ordenador ===" Cyan
    Decir ""

    # --- Node.js ---
    function Buscar-Node {
        $c = Get-Command node -ErrorAction SilentlyContinue
        if ($c) { return $c.Source }
        foreach ($r in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) { if (Test-Path $r) { return $r } }
        return $null
    }
    $node = Buscar-Node
    # el servidor arranca como SYSTEM: necesita un Node instalado para todo el equipo, no solo para tu usuario
    if ($node -and ($node -like ($env:USERPROFILE + "\*"))) {
        $global = Join-Path $env:ProgramFiles "nodejs\node.exe"
        if (Test-Path $global) { $node = $global } else { $node = $null }
    }
    if (-not $node) {
        Decir "No encuentro Node.js. Lo instalo con winget (tarda un par de minutos)..." Yellow
        $winget = Get-Command winget -ErrorAction SilentlyContinue
        if (-not $winget) { throw "No tienes winget. Instala Node.js (versión LTS) desde https://nodejs.org y vuelve a abrir este instalador." }
        winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
        $node = Buscar-Node
        if (-not $node) { throw "No he podido instalar Node.js. Instálalo desde https://nodejs.org (versión LTS) y vuelve a abrir este instalador." }
    }
    $version = (& $node -v).Trim()
    $mayor = [int]($version.TrimStart("v").Split(".")[0])
    if ($mayor -lt 18) { throw "Tu Node.js es el $version y hace falta el 18 o más nuevo. Actualízalo desde https://nodejs.org" }
    Decir "Node.js $version listo." Green

    # --- carpeta y archivos ---
    New-Item -ItemType Directory -Force -Path $destino | Out-Null
    Parar-Servidor
    Copy-Item (Join-Path $aqui "servidor.js") (Join-Path $destino "servidor.js") -Force

    # --- configuración (solo la primera vez) ---
    $cfgRuta = Join-Path $destino "config.json"
    if (-not (Test-Path $cfgRuta)) {
        Decir ""
        Decir "Ahora necesito tu clave de Gemini. La escribes aquí, en tu ordenador: no la mandes por ningún chat." Yellow
        Decir "Si no la tienes: entra en aistudio.google.com/apikey con tu cuenta de Google y pulsa «Create API key»."
        $clave = ""
        for ($i = 0; $i -lt 3 -and -not $clave; $i++) {
            $seg = Read-Host "Clave de Gemini (no se ve al escribir)" -AsSecureString
            $texto = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($seg)).Trim()
            if (-not $texto) { continue }
            try {
                Invoke-RestMethod -Uri "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1" -Headers @{ "x-goog-api-key" = $texto } -TimeoutSec 30 | Out-Null
                $clave = $texto
            } catch {
                $estado = 0
                try { $estado = [int]$_.Exception.Response.StatusCode } catch { }
                if ($estado -eq 400 -or $estado -eq 401 -or $estado -eq 403) { Decir "Gemini dice que esa clave no es válida. Prueba otra vez." Red }
                else { Decir "No he podido comprobarla ahora (¿sin internet?). La guardo igualmente." Yellow; $clave = $texto }
            }
        }
        if (-not $clave) { throw "Sin clave de Gemini no puedo seguir. Vuelve a abrir el instalador cuando la tengas." }
        $pago = $false
        $r = Read-Host "¿Tienes activada la facturación de esa clave en Google AI Studio (plan de pago)? [s/N]"
        if ($r -match "^(s|S|y|Y)") { $pago = $true }
        $bytes = New-Object byte[] 16
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $acceso = (($bytes | ForEach-Object { "{0:x2}" -f $_ }) -join "").Substring(0, 20)
        $obj = [ordered]@{ geminiKey = $clave; clave = $acceso; puerto = 8787; pago = $pago }
        [IO.File]::WriteAllText($cfgRuta, ($obj | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
    } else {
        Decir "Ya había una configuración: la conservo (está en $cfgRuta)." Green
    }
    $cfg = Get-Content $cfgRuta -Raw | ConvertFrom-Json
    $puerto = [int]$cfg.puerto

    # --- solo SYSTEM y administradores pueden leer la carpeta (tiene tu clave de Gemini) ---
    # (identificadores universales: en Windows en español el grupo no se llama "Administrators")
    & icacls $destino /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null

    # --- cortafuegos ---
    try { Remove-NetFirewallRule -DisplayName "Mesa Lista servidor" -ErrorAction SilentlyContinue } catch { }
    New-NetFirewallRule -DisplayName "Mesa Lista servidor" -Direction Inbound -Protocol TCP -LocalPort $puerto -Action Allow -Profile Any | Out-Null

    # --- arranque automático con Windows (aunque no inicies sesión) ---
    try { Unregister-ScheduledTask -TaskName $tarea -Confirm:$false -ErrorAction SilentlyContinue } catch { }
    $accion = New-ScheduledTaskAction -Execute $node -Argument ('"' + (Join-Path $destino "servidor.js") + '"') -WorkingDirectory $destino
    $disparador = New-ScheduledTaskTrigger -AtStartup
    $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $tarea -Action $accion -Trigger $disparador -Settings $ajustes -Principal $principal -Force | Out-Null
    Start-ScheduledTask -TaskName $tarea

    # --- comprobar ---
    Decir "Arrancando el servidor..." Yellow
    $vivo = $false
    for ($i = 0; $i -lt 15 -and -not $vivo; $i++) {
        Start-Sleep -Seconds 1
        try { $p = Invoke-RestMethod -Uri ("http://127.0.0.1:" + $puerto + "/ping") -TimeoutSec 3; if ($p.app -eq "mesalista") { $vivo = $true } } catch { }
    }
    if (-not $vivo) { throw "El servidor no ha arrancado. Mira el archivo $destino\datos\servidor.log o prueba a ejecutar: `"$node`" `"$destino\servidor.js`"" }

    # --- datos para la app ---
    $ips = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" } |
        ForEach-Object { $_.IPAddress })
    $lineas = @()
    $lineas += "DATOS PARA LA APP (Ajustes > Servidor en tu ordenador)"
    $lineas += ""
    foreach ($ip in $ips) { $lineas += ("Dirección: " + $ip + ":" + $puerto) }
    $lineas += ("Clave: " + $cfg.clave)
    $lineas += ""
    $lineas += "Si usas Tailscale, la dirección es la IP de Tailscale de este ordenador (empieza por 100.) con :$puerto"
    [IO.File]::WriteAllLines((Join-Path $destino "DATOS-PARA-LA-APP.txt"), $lineas, (New-Object Text.UTF8Encoding($true)))

    Decir ""
    Decir "LISTO. El servidor ya funciona y arrancará solo cada vez que enciendas el ordenador." Green
    Decir ""
    foreach ($l in $lineas) { Decir $l Cyan }
    Decir ""
    Decir "Estos datos también están en $destino\DATOS-PARA-LA-APP.txt"
    Decir "Para ver lo que hace: $destino\datos\servidor.log"
    Start-Process notepad.exe (Join-Path $destino "DATOS-PARA-LA-APP.txt")
    Fin "Pulsa Intro para cerrar"
} catch {
    Decir ""
    Decir ("Algo ha fallado: " + $_.Exception.Message) Red
    Fin "Pulsa Intro para cerrar"
}
