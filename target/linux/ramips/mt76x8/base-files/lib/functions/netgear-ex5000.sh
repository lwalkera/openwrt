# NETGEAR EX5000: read per-unit data from the stock TBS config item store.
#
# The MAC (sysc+0x30) and the WPS PIN printed on the label (sysc+0x98, 8 ASCII
# digits) live in the valid "llconfig" item (the sysc record) of the store in
# mtd "config" (primary block at 0, backup at 0x10000). Items are log-structured
# ({u16 crc16, u16 len, u8 state, "name\0", value}; state 0x11 = valid), so the
# item's position is not fixed: scan for it, check its CRC-16/XMODEM and the
# "sysc" magic, fall back to the backup block.

# prints "<mac> <pin>" (pin is "-" if not 8 digits) from the first valid record
_ex5000_sysc() {
	local idx dev blk out
	idx=$(find_mtd_index config) || return 1
	dev="${EX5000_CFG_DEV:-/dev/mtd$idx}"
	for blk in 0 1; do
		out=$(dd if="$dev" bs=65536 skip=$blk count=1 2>/dev/null | hexdump -v -e '1/1 "%u\n"' | awk '
		function crc16(lo, n,   i, c, j) {
			c = 0
			for (i = lo; i < lo + n; i++) {
				c = xor(c, lshift(b[i], 8))
				for (j = 0; j < 8; j++)
					c = and(c, 32768) ? and(xor(lshift(c, 1), 4129), 65535) : and(lshift(c, 1), 65535)
			}
			return c
		}
		{ b[NR - 1] = $1 }
		END {
			if (b[0] != 79 || b[1] != 75) exit
			off = 2
			while (off + 5 <= NR) {
				st = b[off + 4]; ln = b[off + 2] + 256 * b[off + 3]
				if (st == 255) break
				if (st == 34) { off += 6; continue }
				if ((st != 0 && st != 17) || ln == 0) break
				if (st == 17 && ln == 349) {
					name = ""
					for (i = off + 5; i < off + 14; i++) name = name sprintf("%c", b[i])
					v = off + 14
					if (name == "llconfig" sprintf("%c", 0) && b[v+336] == 115 && b[v+337] == 121 && \
					    b[v+338] == 115 && b[v+339] == 99 && crc16(off + 5, ln) == b[off] + 256 * b[off + 1]) {
						pin = ""
						for (i = 152; i < 160; i++)
							pin = (b[v+i] >= 48 && b[v+i] <= 57) ? pin sprintf("%c", b[v+i]) : "-"
						if (length(pin) != 8) pin = "-"
						printf "%02x:%02x:%02x:%02x:%02x:%02x %s\n", b[v+48], b[v+49], b[v+50], b[v+51], b[v+52], b[v+53], pin
						exit
					}
				}
				off += ln + ((ln + 5) % 2) + 5
			}
		}')
		case "$out" in
		00:00:00:00:00:00*|ff:ff:ff:ff:ff:ff*|"") ;;
		*) echo "$out"; return 0 ;;
		esac
	done
	return 1
}

# per-unit MAC: "xx:xx:xx:xx:xx:xx"
ex5000_get_mac() {
	local r
	r=$(_ex5000_sysc) || return 1
	echo "${r%% *}"
}

# WPS PIN from the label (8 digits)
ex5000_get_wps_pin() {
	local r
	r=$(_ex5000_sysc) || return 1
	r="${r#* }"
	[ "$r" != "-" ] || return 1
	echo "$r"
}
