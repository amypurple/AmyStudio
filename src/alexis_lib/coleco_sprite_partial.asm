; -----------------------------------------------------------------------------
; ALEXIS partial sprite upload helper
; -----------------------------------------------------------------------------

; Upload A sprite entries from HL to VRAM sprite attribute table at DE.
; Skip the terminator when the range ends at the last entry.
AMY_UPDATE_SPRITES_PARTIAL:
    ld b,a
    add a,a
    add a,a
    add a,e
    ld c,a                    ; low byte of the address after the last entry
    ld a,$A5
    ld ($701F),a
    ld a,e
    out (VDP_CTRL_PORT),a
    ld a,d
    or $40
    out (VDP_CTRL_PORT),a
    call AMY_RELEASE_VDP_GUARD
    ld a,b
    or a
    jr z,AMY_UPDATE_SPRITES_PARTIAL_TERMINATOR
AMY_UPDATE_SPRITES_PARTIAL_LOOP:
    ld a,(hl)
    out (VDP_DATA_PORT),a
    nop
    inc hl
    ld a,(hl)
    out (VDP_DATA_PORT),a
    nop
    inc hl
    ld a,(hl)
    out (VDP_DATA_PORT),a
    nop
    inc hl
    ld a,(hl)
    and $8F
    out (VDP_DATA_PORT),a
    nop
    inc hl
    djnz AMY_UPDATE_SPRITES_PARTIAL_LOOP
AMY_UPDATE_SPRITES_PARTIAL_TERMINATOR:
    ld a,c
    cp $80
    ret z
    ld a,$D0
    out (VDP_DATA_PORT),a
    ret
