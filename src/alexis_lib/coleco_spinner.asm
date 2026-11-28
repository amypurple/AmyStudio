; -----------------------------------------------------------------------------
; ALEXIS spinner enable/disable/reset helpers
; SPINNER_ENABLED, SPINNER_1, SPINNER_2 emitted by project.js when spinners are used.
; -----------------------------------------------------------------------------

; Enable lib4ksa-compatible spinner interrupts.
AMY_ENABLE_SPINNER:
    ld c,a
    ei
    or $FF
    ld (SPINNER_ENABLED),a
    ld a,c
    ret

; Disable lib4ksa-compatible spinner interrupts.
AMY_DISABLE_SPINNER:
    ld c,a
    di
    xor a
    ld (SPINNER_ENABLED),a
    ld a,c
    ret

AMY_RESET_SPINNER1:
    ld c,a
    xor a
    ld (SPINNER_1),a
    ld a,c
    ret

AMY_RESET_SPINNER2:
    ld c,a
    xor a
    ld (SPINNER_2),a
    ld a,c
    ret

AMY_RESET_SPINNERS:
    ld c,a
    xor a
    ld (SPINNER_1),a
    ld (SPINNER_2),a
    ld a,c
    ret
