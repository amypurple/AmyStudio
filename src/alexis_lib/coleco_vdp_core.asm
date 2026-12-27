; -----------------------------------------------------------------------------
; ALEXIS core ColecoVision VDP helpers
; -----------------------------------------------------------------------------

AMY_BUFFER32    EQU $7000

; Write one VDP register while the VBlank NMI may be enabled.
; Input: B = register number, C = value. Clobbers A.
; The register write is two control-port bytes. An NMI between them would read
; the VDP status, reset the control latch, lose this write, and leave the second
; byte to be taken as the first byte of the next VDP access. The $701F marker
; makes the NMI defer its status read until AMY_RELEASE_VDP_GUARD.
; The two bytes are sent directly (OS7 WRITE_REGISTER costs 106 cycles more):
; the caller keeps the OS7 shadows ($73C3 for R0, $73C4 for R1) up to date.
; Do not call from code that already holds the $701F marker.
AMY_VDP_WRITE_REG:
    ld a,$A5
    ld ($701F),a
    ld a,c
    out (VDP_CTRL_PORT),a
    ld a,b
    or $80
    out (VDP_CTRL_PORT),a
    jp AMY_RELEASE_VDP_GUARD


; Fill the 32x24 name table with tile numbers $00..$FF repeated D times.
; For Graphics II picture pages, call with D=3 for 768 entries.
AMY_LOAD_SEQUENTIAL_NAME_TABLE:
    ld a,$00
    out (VDP_CTRL_PORT),a
    ld a,$58
    out (VDP_CTRL_PORT),a
AMY_LOAD_SEQUENTIAL_NAME_TABLE_REPEAT:
    ld b,0
    xor a
AMY_LOAD_SEQUENTIAL_NAME_TABLE_BYTE:
    out (VDP_DATA_PORT),a
    nop
    inc a
    djnz AMY_LOAD_SEQUENTIAL_NAME_TABLE_BYTE
    dec d
    jr nz,AMY_LOAD_SEQUENTIAL_NAME_TABLE_REPEAT
    ret

; Select the default NAME table and update the BIOS/getput11 shadow.
; Input: HL = VRAM base address
AMY_SET_DEFAULT_NAME_TABLE:
    push hl
    push ix
    push iy
    ld a,2
    call INIT_TABLE
    pop iy
    pop ix
    pop hl
    ld ($73F6),hl
    ret

; Copy BC bytes from HL into VRAM destination DE. Legacy alias for AMY_COPY_BYTES_TO_VRAM.
AMY_PUT_VRAM:
    jp AMY_COPY_BYTES_TO_VRAM

; Read BC bytes from VRAM source DE into RAM destination HL.
; Patches the BIOS READ_VRAM count bug: if C != 0, add 1 to B.
AMY_GET_VRAM:
    ld a,c
    or a
    jp z,READ_VRAM
    inc b
    jp READ_VRAM
