; -----------------------------------------------------------------------------
; VRAM transfers that may run while the VBlank NMI is enabled.
; Only the two address bytes are fragile: an NMI between them reads the VDP
; status, resets the control latch and sends the data somewhere else. The $701F
; marker covers exactly those two bytes; the data bytes then flow with NMI live,
; so music, controllers and timers keep running during a long transfer.
; The compiler uses these where NMI is not known to be off, and the plain OS7
; routines elsewhere.
; -----------------------------------------------------------------------------

; Set the VRAM write address. Input: HL = VRAM address. Clobbers A.
AMY_VRAM_SET_WRITE_ADDR:
    ld a,$A5
    ld ($701F),a
    ld a,l
    out (VDP_CTRL_PORT),a
    ld a,h
    or $40
    out (VDP_CTRL_PORT),a
    jp AMY_RELEASE_VDP_GUARD

; OS7 WRITE_VRAM contract: HL = source, DE = VRAM address, BC = count in the
; OS7 form (C bytes, then 256 more for each B above the first when C != 0).
; Same loop and the same 39 cycles per byte as OS7.
AMY_VRAM_WRITE:
    ex de,hl
    call AMY_VRAM_SET_WRITE_ADDR
    ex de,hl
    ld d,b
    ld b,c
    ld c,VDP_DATA_PORT
AMY_VRAM_WRITE_LOOP:
    outi
    nop
    nop
    jp nz,AMY_VRAM_WRITE_LOOP
    dec d
    ret m
    jr nz,AMY_VRAM_WRITE_LOOP
    ret

; OS7 FILL_VRAM contract: HL = VRAM address, DE = count (0 = 65536), A = value.
; Same loop as OS7, without its trailing status read (the NMI owns the status).
AMY_VRAM_FILL:
    ld c,a
    call AMY_VRAM_SET_WRITE_ADDR
AMY_VRAM_FILL_LOOP:
    ld a,c
    out (VDP_DATA_PORT),a
    dec de
    ld a,d
    or e
    jr nz,AMY_VRAM_FILL_LOOP
    ret

; OS7 READ_VRAM contract: DE = VRAM address, HL = destination, BC = count (OS7 form).
; The marker is held for the whole (short) read.
AMY_VRAM_READ:
    ld a,$A5
    ld ($701F),a
    call READ_VRAM
    jp AMY_RELEASE_VDP_GUARD

; Read BC bytes (true count) from VRAM source DE into RAM destination HL.
AMY_GET_VRAM_NMI:
    ld a,c
    or a
    jp z,AMY_VRAM_READ
    inc b
    jp AMY_VRAM_READ

; OS7 PUT_FRAME with the marker held: it sets one VRAM address per row.
AMY_PUT_FRAME:
    ld a,$A5
    ld ($701F),a
    call PUT_FRAME
    jp AMY_RELEASE_VDP_GUARD

; Same as AMY_PUT_AT where the VBlank NMI may be enabled: the address bytes are
; sent under the $701F marker. Self-contained, so a program that only prints
; with NMI on links one routine.
AMY_PUT_AT_NMI:
    ld a,b
    or a
    ret z
    push hl
    call AMY_TEXT_CALC_NAME_ADDRESS
    call AMY_VRAM_SET_WRITE_ADDR
    pop hl
AMY_PUT_AT_NMI_LOOP:
    ld a,(hl)
    out (VDP_DATA_PORT),a
    inc hl
    djnz AMY_PUT_AT_NMI_LOOP
    ret

; `screen on` where the compiler cannot tell whether NMI is already enabled.
; Disabled (the usual case): the plain write above, so a VBlank that is already
; pending fires right after it and its frame service is not skipped.
; Already enabled: only the display bit changes, and the write is guarded
; because the NMI could split it.
AMY_SCREEN_ON_NMI_ANY:
    ld a,($73C4)
    bit 5,a
    jp z,AMY_SCREEN_ON_NMI
    or $40
    ld ($73C4),a
    ld c,a
    ld b,1
    call AMY_VDP_WRITE_REG
    ei
    ret

; `nmi on` where the compiler cannot tell whether NMI is already enabled.
; Already enabled: nothing to write (an unguarded write could be split by the NMI).
; Disabled: the plain write above, so a pending VBlank fires right after it.
AMY_ENABLE_NMI_ANY:
    ld a,($73C4)
    bit 5,a
    jp z,AMY_ENABLE_NMI
    ei
    ret
