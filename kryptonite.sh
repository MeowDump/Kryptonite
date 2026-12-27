#!/system/bin/sh
# Kryptonite core: kryptonite.sh <apply|boot|reset|set k v ...|set-apply k v ...|get|status|toggle-max|migrate|presets-read|presets-write b64|log|log-clear>

MODDIR=${MODDIR:-${0%/*}}
CFG_DIR=/data/adb/kryptonite
CFG=$CFG_DIR/customize.txt
LOG=$CFG_DIR/debug.log
PRESETS=$CFG_DIR/presets.json
STATE=$CFG_DIR/state
CFG_VERSION=2

for d in /data/adb/ksu/bin /data/adb/ap/bin /data/adb/magisk; do
    [ -d "$d" ] && case ":$PATH:" in *":$d:"*) ;; *) PATH="$PATH:$d" ;; esac
done
export PATH

BB=""
for b in /data/adb/ksu/bin/busybox /data/adb/ap/bin/busybox /data/adb/magisk/busybox; do
    [ -x "$b" ] && { BB="$b"; break; }
done
if ! command -v awk >/dev/null 2>&1 && [ -n "$BB" ]; then
    awk() { "$BB" awk "$@"; }
fi

mkdir -p "$CFG_DIR" "$STATE" 2>/dev/null

log() {
    lvl=$1
    tag=$2
    shift 2
    printf '[%s] %s %-7s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$lvl" "$tag" "$*" >> "$LOG"
}

debug_on() {
    [ "${debug:-0}" = 1 ] && return 0
    grep -q '^debug=1' "$CFG" 2>/dev/null
}

dlog() {
    debug_on || return 0
    log D "$@"
}

trim_log() {
    [ -f "$LOG" ] || return 0
    max=600; keep=300
    debug_on && { max=4000; keep=2000; }
    n=$(wc -l < "$LOG" 2>/dev/null)
    [ "${n:-0}" -gt "$max" ] && { tail -n "$keep" "$LOG" > "$LOG.tmp" && mv -f "$LOG.tmp" "$LOG"; }
}

SAT_PROP=persist.sys.sf.color_saturation

ours() {
    case "$1" in *.????) return 0 ;; esac
    return 1
}

note_sys() {
    is_float "$1" || return 0
    ours "$1" && return 0
    printf '%s\n' "$1" > "$STATE/sys_saturation"
}

sys_sat() {
    v=$(cat "$STATE/sys_saturation" 2>/dev/null)
    if ! is_float "$v"; then
        v=$(getprop "$SAT_PROP" 2>/dev/null)
        ours "$v" && v=""
    fi
    is_float "$v" && clampf "$v" 0 2 && return 0
    echo 1.00
}

mark_ours() {
    m=$(awk -v v="$1" 'BEGIN{ printf "%.2f01", v }')
    printf '%s\n' "$m" > "$STATE/sentinel"
    setprop "$SAT_PROP" "$m" 2>/dev/null
}

restore_sys_prop() {
    v=$(cat "$STATE/sys_saturation" 2>/dev/null)
    is_float "$v" || return 0
    printf '%s\n' "$v" > "$STATE/sentinel"
    setprop "$SAT_PROP" "$v" 2>/dev/null
}

defaults() {
    saturation=$(sys_sat)
    max_saturation=0
    matrix=0
    contrast=1.00
    brightness=0.00
    red=1.00
    green=1.00
    blue=1.00
    color_mode=-1
    samsung_mode=-1
    boot_apply=1
    boot_delay=0
    oneui_unlock=0
    debug=0
}

KEYS="saturation max_saturation matrix contrast brightness red green blue color_mode samsung_mode boot_apply boot_delay oneui_unlock debug"

is_float() {
    case "$1" in
        ''|-|.|-.|*[!0-9.-]*|*.*.*|?*-*) return 1 ;;
    esac
    return 0
}

is_int() {
    case "$1" in
        ''|-|*[!0-9-]*|?*-*) return 1 ;;
    esac
    return 0
}

clampf() {
    awk -v v="$1" -v lo="$2" -v hi="$3" 'BEGIN{ if (v<lo) v=lo; if (v>hi) v=hi; printf "%.2f", v }'
}

clampi() {
    v=$1
    [ "$v" -lt "$2" ] && v=$2
    [ "$v" -gt "$3" ] && v=$3
    echo "$v"
}

assign() {
    k=$1
    v=$(printf '%s' "$2" | tr -d ' \r\t')
    case "$k" in
        saturation) is_float "$v" || return 2; saturation=$(clampf "$v" 0 2) ;;
        contrast) is_float "$v" || return 2; contrast=$(clampf "$v" 0.5 1.5) ;;
        brightness) is_float "$v" || return 2; brightness=$(clampf "$v" -0.25 0.25) ;;
        red) is_float "$v" || return 2; red=$(clampf "$v" 0.5 1.2) ;;
        green) is_float "$v" || return 2; green=$(clampf "$v" 0.5 1.2) ;;
        blue) is_float "$v" || return 2; blue=$(clampf "$v" 0.5 1.2) ;;
        max_saturation|matrix|boot_apply|oneui_unlock|debug)
            case "$v" in 1|true|on) eval "$k=1" ;; 0|false|off) eval "$k=0" ;; *) return 2 ;; esac ;;
        color_mode) is_int "$v" || return 2; color_mode=$(clampi "$v" -1 2) ;;
        samsung_mode) is_int "$v" || return 2; samsung_mode=$(clampi "$v" -1 4) ;;
        boot_delay) is_int "$v" || return 2; boot_delay=$(clampi "$v" 0 120) ;;
        *) return 1 ;;
    esac
    return 0
}

load_config() {
    defaults
    version=0
    PARSED=""
    REJECTED=""
    if [ ! -f "$CFG" ]; then
        CFG_STATE="missing"
        return 0
    fi
    if [ ! -r "$CFG" ]; then
        CFG_STATE="not readable"
        return 0
    fi
    CFG_STATE="read"
    while IFS='=' read -r k v || [ -n "$k" ]; do
        k=$(printf '%s' "$k" | tr -d ' \r\t')
        case "$k" in ''|'#'*) continue ;; esac
        if [ "$k" = version ]; then
            v=$(printf '%s' "$v" | tr -d ' \r\t')
            is_int "$v" && version=$v
            continue
        fi
        assign "$k" "$v"
        r=$?
        case "$r" in
            0) PARSED="$PARSED $k=$(eval "printf '%s' \"\$$k\"")" ;;
            2) REJECTED="$REJECTED $k=$(printf '%s' "$v" | tr -d ' \r\t')" ;;
            *) REJECTED="$REJECTED $k(unknown key)" ;;
        esac
    done < "$CFG"
    if [ "$version" -lt "$CFG_VERSION" ]; then
        contrast=1.00
    fi
}

log_config() {
    if [ "$CFG_STATE" = "read" ]; then
        dlog config "file=$CFG state=read size=$(wc -c < "$CFG" 2>/dev/null | tr -d ' ') version=$version"
        dlog config "parsed$PARSED"
        [ -n "$REJECTED" ] && log W config "rejected$REJECTED (defaults used)"
    else
        log W config "file=$CFG state=$CFG_STATE (defaults used)"
    fi
    dlog config "effective saturation=$saturation max=$max_saturation matrix=$matrix contrast=$contrast brightness=$brightness rgb=$red/$green/$blue color_mode=$color_mode samsung_mode=$samsung_mode boot_apply=$boot_apply boot_delay=$boot_delay oneui_unlock=$oneui_unlock"
}

save_config() {
    tmp="$CFG.tmp.$$"
    {
        printf 'version=%s\n' "$CFG_VERSION"
        for k in $KEYS; do
            eval "printf '%s=%s\n' \"$k\" \"\$$k\""
        done
    } > "$tmp" && mv -f "$tmp" "$CFG"
    chmod 0644 "$CFG" 2>/dev/null
}

prop() { getprop "$1" 2>/dev/null; }

ONEUI_CACHE=""
is_oneui() {
    [ -n "$ONEUI_CACHE" ] && { [ "$ONEUI_CACHE" = 1 ]; return; }
    if detect_oneui; then ONEUI_CACHE=1; return 0; fi
    ONEUI_CACHE=0
    return 1
}

detect_oneui() {
    [ -n "$(prop ro.build.version.oneui)" ] && return 0
    [ -n "$(prop ro.build.version.sem)" ] && return 0
    case "$(prop ro.product.system.brand)$(prop ro.product.manufacturer)" in
        *[Ss][Aa][Mm][Ss][Uu][Nn][Gg]*) [ -d /system/priv-app/SecSettings ] || [ -d /system/priv-app/SecSettings2 ] && return 0 ;;
    esac
    return 1
}

root_manager() {
    if [ -n "$KSU" ] || [ -d /data/adb/ksu ]; then
        if [ -n "$APATCH" ] || [ -d /data/adb/ap ]; then echo APatch; else echo KernelSU; fi
    elif [ -n "$APATCH" ] || [ -d /data/adb/ap ]; then
        echo APatch
    elif [ -d /data/adb/magisk ] || command -v magisk >/dev/null 2>&1; then
        echo Magisk
    else
        echo Unknown
    fi
}

sf_ok() {
    out=$(service check SurfaceFlinger 2>/dev/null)
    case "$out" in *"not found"*) ;; *found*) return 0 ;; esac
    service list 2>/dev/null | grep -q '[[:space:]]SurfaceFlinger:' && return 0
    return 1
}

sf() {
    out=$(service call SurfaceFlinger "$@" 2>&1)
    rc=$?
    reply=$(printf '%s' "$out" | tr '\n' ' ' | sed 's/  */ /g; s/ $//' | cut -c1-100)
    code=$1
    shift
    args=$*
    case "$out" in
        *rror*|*xception*|*"not found"*|"")
            log E sf "code=$code args=\"$args\" exit=$rc reply=\"$reply\""
            return 1
            ;;
    esac
    dlog sf "code=$code args=\"$args\" exit=$rc reply=\"$reply\""
    return 0
}

advanced_allowed() {
    is_oneui && [ "$oneui_unlock" != 1 ] && return 1
    return 0
}

matrix_args() {
    awk -v c="$contrast" -v b="$brightness" -v r="$red" -v g="$green" -v bl="$blue" 'BEGIN{
        o = 0.5 * (1 - c) + b
        printf "f %.4f f 0 f 0 f 0 ", c*r
        printf "f 0 f %.4f f 0 f 0 ", c*g
        printf "f 0 f 0 f %.4f f 0 ", c*bl
        printf "f %.4f f %.4f f %.4f f 1", o, o, o
    }'
}

apply_samsung_mode() {
    is_oneui || return 0
    command -v settings >/dev/null 2>&1 || return 0
    if [ "$samsung_mode" -ge 0 ]; then
        if [ ! -f "$STATE/samsung_orig" ]; then
            settings get system screen_mode_setting 2>/dev/null > "$STATE/samsung_orig"
        fi
        settings put system screen_mode_setting "$samsung_mode" >/dev/null 2>&1 && log I samsung "screen_mode=$samsung_mode"
    elif [ -f "$STATE/samsung_orig" ]; then
        o=$(cat "$STATE/samsung_orig")
        is_int "$o" && settings put system screen_mode_setting "$o" >/dev/null 2>&1 && log I samsung "screen_mode=$o restored=yes"
        rm -f "$STATE/samsung_orig"
    fi
}

apply_all() {
    if debug_on; then
        if is_oneui; then dlog oneui "detected=yes version=$(prop ro.build.version.oneui) advanced=$(advanced_allowed && echo allowed || echo blocked)"; else dlog oneui "detected=no"; fi
        dlog prop "before=$(getprop "$SAT_PROP" 2>/dev/null)"
    fi
    if ! sf_ok; then
        log E apply "source=${SRC:-cli} result=failed reason=surfaceflinger_not_found"
        echo "error=sf_missing"
        return 1
    fi
    sat=$saturation
    [ "$max_saturation" = 1 ] && sat=2.0
    ok=1
    mark_ours "$sat"
    sf 1022 f "$sat" || ok=0

    if advanced_allowed; then
        if [ "$matrix" = 1 ]; then
            # shellcheck disable=SC2046
            sf 1015 i32 1 $(matrix_args) && : > "$STATE/matrix_on" || ok=0
        elif [ -f "$STATE/matrix_on" ]; then
            sf 1015 i32 0
            rm -f "$STATE/matrix_on"
        fi
        if [ "$color_mode" -ge 0 ]; then
            sf 1023 i32 "$color_mode" && : > "$STATE/mode_on" || ok=0
        elif [ -f "$STATE/mode_on" ]; then
            nm=$(prop persist.sys.sf.native_mode)
            is_int "$nm" || nm=0
            sf 1023 i32 "$nm"
            rm -f "$STATE/mode_on"
        fi
    else
        [ "$matrix" = 1 ] || [ "$color_mode" -ge 0 ] && log W apply "oneui=locked skipped=matrix,color_mode"
        if [ -f "$STATE/matrix_on" ]; then sf 1015 i32 0; rm -f "$STATE/matrix_on"; fi
        if [ -f "$STATE/mode_on" ]; then
            nm=$(prop persist.sys.sf.native_mode); is_int "$nm" || nm=0
            sf 1023 i32 "$nm"; rm -f "$STATE/mode_on"
        fi
    fi

    apply_samsung_mode
    date +%s > "$STATE/last_apply"
    dlog prop "after=$(getprop "$SAT_PROP" 2>/dev/null) marker=$(cat "$STATE/sentinel" 2>/dev/null)"
    if [ "$ok" = 1 ]; then
        log I apply "source=${SRC:-cli} saturation=$sat matrix=$matrix color_mode=$color_mode samsung_mode=$samsung_mode result=ok"
        echo "ok=1"
    else
        log W apply "source=${SRC:-cli} saturation=$sat matrix=$matrix color_mode=$color_mode samsung_mode=$samsung_mode result=failed"
        echo "ok=0"
    fi
    trim_log
    return 0
}

reset_display() {
    sf_ok && {
        sf 1022 f "$(sys_sat)"
        [ -f "$STATE/matrix_on" ] && sf 1015 i32 0
        if [ -f "$STATE/mode_on" ]; then
            nm=$(prop persist.sys.sf.native_mode); is_int "$nm" || nm=0
            sf 1023 i32 "$nm"
        fi
    }
    rm -f "$STATE/matrix_on" "$STATE/mode_on"
    restore_sys_prop
}

print_status() {
    load_config
    printf 'version=%s\n' "$(grep '^version=' "$MODDIR/module.prop" 2>/dev/null | cut -d= -f2-)"
    for k in $KEYS; do eval "printf '%s=%s\n' \"$k\" \"\$$k\""; done
    if is_oneui; then echo "oneui=1"; else echo "oneui=0"; fi
    printf 'oneui_version=%s\n' "$(prop ro.build.version.oneui)"
    if sf_ok; then echo "sf=1"; else echo "sf=0"; fi
    printf 'root=%s\n' "$(root_manager)"
    printf 'brand=%s\n' "$(prop ro.product.brand)"
    printf 'model=%s\n' "$(prop ro.product.model)"
    printf 'device=%s\n' "$(prop ro.product.device)"
    printf 'sdk=%s\n' "$(prop ro.build.version.sdk)"
    printf 'release=%s\n' "$(prop ro.build.version.release)"
    printf 'system_saturation=%s\n' "$(sys_sat)"
    printf 'last_apply=%s\n' "$(cat "$STATE/last_apply" 2>/dev/null)"
    [ -f "$STATE/boot_skipped" ] && echo "boot_skipped=1"
    is_oneui && command -v settings >/dev/null 2>&1 && printf 'samsung_current=%s\n' "$(settings get system screen_mode_setting 2>/dev/null)"
    return 0
}

can_wait_prop() {
    command -v resetprop >/dev/null 2>&1 || return 1
    resetprop --help 2>&1 | grep -q -- '-w'
}

on_prop_change() {
    new=$(getprop "$SAT_PROP" 2>/dev/null)
    mine=$(cat "$STATE/sentinel" 2>/dev/null)
    [ "$new" = "$mine" ] && { dlog watch "property=$new source=kryptonite action=none"; return 0; }
    oldsys=$(sys_sat)
    note_sys "$new"
    load_config
    [ "$boot_apply" = 1 ] || return 0
    if [ "$max_saturation" != 1 ] && [ "$matrix" != 1 ] && [ "$saturation" = "$oldsys" ]; then
        printf '%s\n' "$new" > "$STATE/sentinel"
        log I watch "property=$new source=android action=none reason=system_look"
        return 0
    fi
    now_s=$(date +%s)
    if [ $((now_s - win_start)) -gt 60 ]; then win_start=$now_s; resets=0; fi
    resets=$((resets + 1))
    if [ "$resets" -gt 5 ]; then
        log W watch "resets_per_minute=$resets action=stopped"
        return 1
    fi
    sleep 1
    log I watch "property=$new source=android action=reapply"
    SRC=watch apply_all >/dev/null 2>&1
    return 0
}

watch_resets() {
    win_start=$(date +%s)
    resets=0
    if can_wait_prop; then
        log I watch "mode=event resetprop=$(command -v resetprop)"
        while :; do
            cur=$(getprop "$SAT_PROP" 2>/dev/null)
            resetprop -w "$SAT_PROP" "$cur" >/dev/null 2>&1 || { log W watch "mode=event stopped=yes"; return 0; }
            on_prop_change || return 0
        done
    fi
    log I watch "mode=poll interval=3s duration=600s resetprop=$(command -v resetprop 2>/dev/null || echo none)"
    last=$(getprop "$SAT_PROP" 2>/dev/null)
    t=0
    while [ "$t" -lt 600 ]; do
        sleep 3
        t=$((t + 3))
        cur=$(getprop "$SAT_PROP" 2>/dev/null)
        [ "$cur" = "$last" ] && continue
        last=$cur
        on_prop_change || return 0
        last=$(getprop "$SAT_PROP" 2>/dev/null)
    done
    log I watch "mode=poll finished=yes"
}

sf_restarted() {
    now=$(pidof surfaceflinger 2>/dev/null)
    [ -n "$sfpid" ] && [ "$sfpid" != "$now" ]
}

boot_apply() {
    load_config
    rm -f "$STATE/boot_pending" "$STATE/boot_skipped"
    cur=$(getprop "$SAT_PROP" 2>/dev/null)
    prev=$(cat "$STATE/sentinel" 2>/dev/null)
: > "$LOG"
    log I boot "start module=$(grep '^version=' "$MODDIR/module.prop" 2>/dev/null | cut -d= -f2-) code=$(grep '^versionCode=' "$MODDIR/module.prop" 2>/dev/null | cut -d= -f2-) apply_at_boot=$boot_apply debug=$debug"
    if debug_on; then
        dlog env "root=$(root_manager) android=$(prop ro.build.version.release) sdk=$(prop ro.build.version.sdk) model=\"$(prop ro.product.model)\" uid=$(id -u 2>/dev/null) selinux=$(getenforce 2>/dev/null)"
        dlog boot "wait_boot_completed=${BOOT_WAIT:-?}s wait_surfaceflinger=${SF_WAIT:-?}s"
        dlog prop "boot=${cur:-unset} marker=${prev:-none} system=$(sys_sat)"
    fi
    log_config
    note_sys "$cur"
    if [ "$boot_apply" != 1 ]; then
        log I boot "skipped reason=apply_at_boot_off"
        rm -f "$STATE/matrix_on" "$STATE/mode_on"
        restore_sys_prop
        return 0
    fi
    crashes=$(cat "$STATE/sf_crashes" 2>/dev/null | tr -cd '0-9')
    crashes=${crashes:-0}
    if [ "$crashes" -ge 2 ]; then
        log W boot "skipped reason=surfaceflinger_restarted_twice (apply from WebUI to resume)"
        : > "$STATE/boot_skipped"
        return 0
    fi
    [ "$boot_delay" -gt 0 ] && { log I boot "delay=${boot_delay}s"; sleep "$boot_delay"; }
    android_done=0
    [ -n "$prev" ] && [ -n "$cur" ] && [ "$cur" != "$prev" ] && android_done=1


    sfpid=$(pidof surfaceflinger 2>/dev/null)
    load_config
    res=$(SRC=boot apply_all 2>&1 | tr '\n' ' ')
    sleep 3
    if sf_restarted; then
        echo $((crashes + 1)) > "$STATE/sf_crashes"
        log E boot "surfaceflinger_restarted pid=$sfpid->${now:-none} action=reset_to_defaults"
        reset_display
        return 0
    fi
    rm -f "$STATE/sf_crashes"
    case "$res" in
        *ok=1*) status=ok ;;
        *) status=failed ;;
    esac
    if [ "$android_done" = 1 ]; then
        log I boot "done result=$status android_reset=before_apply"
    else
        log I boot "done result=$status android_reset=pending"
    fi
    watch_resets
}

cmd=$1
[ $# -gt 0 ] && shift
case "$cmd" in
    apply) rm -f "$STATE/sf_crashes" "$STATE/boot_skipped"; load_config; log_config; SRC=webui apply_all ;;
    boot) boot_apply ;;
    reset)
        load_config
        keep_boot=$boot_apply; keep_delay=$boot_delay; keep_unlock=$oneui_unlock
        defaults
        boot_apply=$keep_boot; boot_delay=$keep_delay; oneui_unlock=$keep_unlock
        save_config
        reset_display
        apply_samsung_mode
        log I reset "source=webui saturation=$(sys_sat) matrix=0 color_mode=restored"
        echo "ok=1"
        ;;
    set-apply)
        rm -f "$STATE/sf_crashes" "$STATE/boot_skipped"
        load_config
        while [ $# -ge 2 ]; do
            assign "$1" "$2"
            shift 2
        done
        save_config
        load_config
        log_config
        SRC=webui apply_all
        ;;
    set)
        load_config
        bad=""
        while [ $# -ge 2 ]; do
            assign "$1" "$2" || bad="$bad $1"
            shift 2
        done
        save_config
        [ -n "$bad" ] && echo "ignored=$bad"
        echo "ok=1"
        ;;
    get|status) print_status ;;
    toggle-max)
        load_config
        if [ "$max_saturation" = 1 ]; then max_saturation=0; else max_saturation=1; fi
        save_config
        apply_all >/dev/null
        echo "max_saturation=$max_saturation"
        ;;
    migrate) load_config; save_config ;;
    presets-read) [ -f "$PRESETS" ] && cat "$PRESETS" || echo "[]" ;;
    presets-write)
        if [ -n "$1" ]; then
            if printf '%s' "$1" | base64 -d > "$PRESETS.tmp" 2>/dev/null; then
                mv -f "$PRESETS.tmp" "$PRESETS"
                echo "ok=1"
            else
                rm -f "$PRESETS.tmp"
                echo "ok=0"
            fi
        fi
        ;;
    log) tail -n "${1:-200}" "$LOG" 2>/dev/null ;;
    log-clear) : > "$LOG"; echo "ok=1" ;;
    *) echo "usage: kryptonite.sh apply|boot|reset|set k v ...|set-apply k v ...|status|toggle-max|presets-read|presets-write b64|log [n]|log-clear"; exit 1 ;;
esac
