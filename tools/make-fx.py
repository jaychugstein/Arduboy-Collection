#!/usr/bin/env python3
"""Makes collection-fx.bin (Arduboy FX) from collection.bin (Arduboy FX-C). By Jay Chugstein. SPDX-License-Identifier: MIT

The two Arduboys wire up the chip that holds the games differently. The FX-C picks it with
pin E2, and the FX with pin D1. So every spot in a game that uses one has to use the other.
Nothing else changes: not the art, the sounds, the menu or the size.

Run it from the main folder each time collection.bin changes:  python3 tools/make-fx.py
Then put the two sha256 lines it prints into install.js.
"""
import hashlib, struct, sys

SWAP = {0x9872: 0x9859,   # cbi PORTE,2 -> cbi PORTD,1   chip on
        0x9A72: 0x9A59,   # sbi PORTE,2 -> sbi PORTD,1   chip off
        0x9A6A: 0x9A51}   # sbi DDRE,2  -> sbi DDRD,1    pin is an output
# games that set all of port D in one go at the start: D1 has to be the output, not D2
START     = struct.pack('<4H', 0xE384, 0xB98B, 0xEF84, 0xB98A)   # PORTD=0x34, DDRD=0xF4
START_FX  = struct.pack('<4H', 0xE382, 0xB98B, 0xEF82, 0xB98A)   # PORTD=0x32, DDRD=0xF2

def convert(cart):
    out, at, games = bytearray(cart), 0, 0
    while cart[at:at + 7] == b'ARDUBOY':
        h = cart[at:at + 256]
        size, page, after = h[14] * 128, h[15] << 8 | h[16], h[10] << 8 | h[11]
        if size and page != 0xFFFF:
            name, a = h[57:].split(b'\0')[0].decode(), page * 256
            code = bytearray(cart[a:a + size]); n = 0
            sets_pin = code.count(START)
            code = bytearray(bytes(code).replace(START, START_FX))
            for i in range(0, size, 2):
                word = code[i] | code[i + 1] << 8
                if word in SWAP:
                    code[i:i + 2] = struct.pack('<H', SWAP[word]); n += 1; sets_pin += word == 0x9A6A
            if sets_pin != 1:
                sys.exit(f'{name}: it starts up in a way this tool does not know. Stopped, nothing written.')
            out[a:a + size] = code; games += 1; print(f'{name}: {n} spots')
        if after == 0xFFFF or after * 256 <= at: break
        at = after * 256
    return bytes(out), games

if __name__ == '__main__':
    cart = open('collection.bin', 'rb').read()
    fx, games = convert(cart)
    open('collection-fx.bin', 'wb').write(fx)
    print(games, 'games')
    print('collection.bin   ', hashlib.sha256(cart).hexdigest())
    print('collection-fx.bin', hashlib.sha256(fx).hexdigest())
