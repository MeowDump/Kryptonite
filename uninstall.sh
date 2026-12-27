#!/system/bin/sh
CFG_DIR=/data/adb/kryptonite
orig=$(cat "$CFG_DIR/state/samsung_orig" 2>/dev/null | tr -cd '0-9')
sat=$(cat "$CFG_DIR/state/sys_saturation" 2>/dev/null | tr -cd '0-9.')
if [ -n "$orig$sat" ]; then
    (
        until [ "$(getprop sys.boot_completed)" = "1" ]; do sleep 3; done
        sleep 10
        [ -n "$orig" ] && settings put system screen_mode_setting "$orig"
        [ -n "$sat" ] && setprop persist.sys.sf.color_saturation "$sat"
        rm -rf "$CFG_DIR"
    ) &
else
    rm -rf "$CFG_DIR"
fi
