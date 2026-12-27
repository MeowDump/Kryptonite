#!/system/bin/sh
SKIPUNZIP=0

CONFIG="/data/adb/kryptonite"
LOG="$CONFIG/install.log"
SRC="$MODPATH/module.prop"
LIVE="/data/adb/modules/Kryptonite"
mkdir -p "$CONFIG"
: > "$LOG"

MODNAME=$(grep_prop name "$TMPDIR/module.prop")
MODVER=$(grep_prop version "$TMPDIR/module.prop")
AUTHOR=$(grep_prop author "$TMPDIR/module.prop")
TIME=$(date "+%d, %b - %H:%M %Z")

BRAND=$(getprop ro.product.brand)
MODEL=$(getprop ro.product.model)
DEVICE=$(getprop ro.product.device)
ANDROID=$(getprop ro.build.version.release)
SDK=$(getprop ro.build.version.sdk)
ARCH=$(getprop ro.product.cpu.abi)
BUILD_DATE=$(getprop ro.build.date)
ROM_TYPE=$(getprop ro.build.type)
ONEUI=$(getprop ro.build.version.oneui)
SE=$(getenforce 2>/dev/null)
KERNEL=$(uname -r)

debug() {
    ui_print "$1"
    echo "$1" >> "$LOG"
}

release_source() {
    debug " ✦ Redirecting to release source..."
    sleep 1
    nohup am start -a android.intent.action.VIEW -d https://t.me/MeowDump >/dev/null 2>&1 &
}

chmod +x "$MODPATH/hello.sh"
sh "$MODPATH/hello.sh"

debug " "
debug "┌──── Module Info ────────────────────┐"
debug "│ $MODNAME "
debug "│ By $AUTHOR"
debug "│ Version: $MODVER"
debug "│ Started at: $TIME"
debug "└────────────────────────────────────┘"
debug " "

[ "$BOOTMODE" = "true" ] || abort "Please install from Magisk, KernelSU or APatch (recovery is not supported)"

debug "┌── Root Info ────────────────────────┐"
if [ -n "$APATCH" ]; then
    debug "│ Provider       : APatch"
    debug "│ APatch Version : $APATCH_VER_CODE"
elif [ -n "$KSU" ]; then
    debug "│ Provider       : KernelSU"
    debug "│ Kernel Version : $KSU_KERNEL_VER_CODE"
    debug "│ KSU Version    : $KSU_VER_CODE"
elif [ -n "$MAGISK_VER_CODE" ]; then
    debug "│ Provider        : Magisk"
    debug "│ Magisk Version  : $MAGISK_VER_CODE"
else
    debug "│ Provider       : Unknown"
fi
if [ -n "$KSU$APATCH" ] && [ -d /data/adb/magisk ]; then
    debug "│ ⚠ Magisk files found next to KernelSU/APatch."
    debug "│   Kryptonite works, but mixing root"
    debug "│   managers can cause other problems."
fi
debug "└───────────────────────────────────┘"
debug " "

debug "┌── Device Info ─────────────────────┐"
debug "│ Brand      : $BRAND"
debug "│ Model      : $MODEL"
debug "│ Device     : $DEVICE"
debug "│ Arch       : $ARCH"
debug "│ Android    : $ANDROID (SDK $SDK)"
debug "│ Kernel     : $KERNEL"
[ -n "$ONEUI" ] && debug "│ One UI     : $ONEUI"
debug "└───────────────────────────────────┘"
debug " "

debug "┌── ROM Info ────────────────────────┐"
debug "│ ROM Type   : $ROM_TYPE"
debug "│ Build Date : $BUILD_DATE"
debug "│ SELinux    : $SE"
debug "└───────────────────────────────────┘"
debug " "

if [ -n "$ONEUI" ]; then
    debug " ✦ Samsung One UI detected: safe mode on."
    debug "   Saturation and Samsung screen modes are used;"
    debug "   matrix and colour-mode calls stay off unless"
    debug "   you unlock them in the WebUI."
fi

if [ -f "$CONFIG/customize.txt" ]; then
    debug " ✦ Keeping your saved colours"
elif [ -n "$ONEUI$(getprop ro.build.version.sem)" ]; then
    debug " ✦ One UI: building a safe default configuration"
elif [ -f "$MODPATH/customize.txt" ]; then
    debug " ✦ Creating default configuration"
    cp -f "$MODPATH/customize.txt" "$CONFIG/customize.txt"
fi
MODDIR="$MODPATH" sh "$MODPATH/kryptonite.sh" migrate

debug " ✦ Setting permissions..."
set_perm_recursive "$MODPATH" 0 0 0755 0644
for f in kryptonite.sh service.sh action.sh uninstall.sh; do
    [ -f "$MODPATH/$f" ] && set_perm "$MODPATH/$f" 0 0 0755
done

if [ -d "$LIVE" ] && [ -f "$SRC" ]; then
    debug " ✦ Handling Module Properties  "
    cp -f "$SRC" "$LIVE/module.prop"
    touch "$LIVE/update"
fi

debug " ✦ After reboot, open the WebUI"
debug "    to adjust colours 🎨"
release_source

# Remove old config dir if exists 
[ ! -d "/data/adb/display" ] || rm -rf "/data/adb/display"
