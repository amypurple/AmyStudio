; =============================================================================
; MDKRLE.asm - MDK-RLE Decompression Routine
; =============================================================================
; RLE compression by Marcel de Kogel (1998)
; Z80 decompressor code is required here.
; =============================================================================
; IN: HL -> Source compressed data
;     DE -> Destination VRAM address
; =============================================================================
; Notes:
; - Run loop timing: OUT (C),A (12 T) + DJNZ (13 T) is only 25 T between VRAM
;   writes, under the 29 T minimum. One NOP restores 29 T.
; - Future optimization candidate: test whether the RLE path can also use a
;   tighter loop shape without stressing the VDP data port.
mdkrle_decompress:
    call    mdkrle_set_write_addr
    ld      c, $be
mdkrle_main_loop:
    ld      a,(hl)
    inc     hl
    cp      $ff
    ret     z
    bit     7,a
    jr      z,mdkrle_handle_rle
    and     $7f
    inc     a
    ld      b,a
    ld      a,(hl)
    inc     hl
mdkrle_handle_raw_loop:
    out     (c),a
    nop                           ; 12 + 4 + 13 = 29 T between VRAM writes
    djnz    mdkrle_handle_raw_loop
    jr      mdkrle_main_loop
mdkrle_handle_rle:
    inc     a
    ld      b,a
mdkrle_handle_rle_loop:
    outi
    jr      z, mdkrle_main_loop
    jp      mdkrle_handle_rle_loop

mdkrle_set_write_addr:
    ld      c, $bf
    out     (c), e
    set     6, d
    out     (c), d
    res     6, d
    ret
