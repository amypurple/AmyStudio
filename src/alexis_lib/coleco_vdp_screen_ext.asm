; -----------------------------------------------------------------------------
; ALEXIS additional screen-control helpers
; Reads BIOS VDP register 1 shadow ($73C4) to preserve existing flags.
; -----------------------------------------------------------------------------

; Turn screen on while forcing NMI disabled.
; Sets VDP R1 bit 6 (screen enable), clears bit 5 (no-NMI-override).
AMY_SCREEN_ON_NO_NMI:
    di
    ld a,($73C4)
    or $40
    and $DF
    ld ($73C4),a
    ld c,a
    ld b,1
    jp AMY_VDP_WRITE_REG
