// Package idgen generates packet IDs: CSPRNG strings over [a-z0-9]
// (spec v3.2: 12-16 chars, matching packet.id's CHECK constraint). With 36
// symbols, 12 chars give ~62 bits of entropy, enough that IDs printed on
// public QR codes can't be enumerated; callers still retry on the rare
// primary-key collision.
package idgen

import (
	"crypto/rand"
	"fmt"
)

// PacketIDLength is the length of newly generated packet IDs.
const PacketIDLength = 12

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"

// maxUnbiased is the largest multiple of len(alphabet) that fits in a byte;
// bytes at or above it are rejected so every symbol is equally likely.
const maxUnbiased = 256 - (256 % len(alphabet))

// NewPacketID returns a fresh PacketIDLength-char ID.
func NewPacketID() (string, error) {
	return random(PacketIDLength)
}

func random(n int) (string, error) {
	out := make([]byte, 0, n)
	buf := make([]byte, n*2)
	for len(out) < n {
		if _, err := rand.Read(buf); err != nil {
			return "", fmt.Errorf("read random bytes: %w", err)
		}
		for _, b := range buf {
			if int(b) >= maxUnbiased {
				continue
			}
			out = append(out, alphabet[int(b)%len(alphabet)])
			if len(out) == n {
				break
			}
		}
	}
	return string(out), nil
}
