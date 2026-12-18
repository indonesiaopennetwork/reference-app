package qrsvc

import "testing"

func TestAdminPath(t *testing.T) {
	for path, want := range map[string]bool{
		"packets": true, "packets/abcdefghijkl/pause": true,
		"apps": true, "apps/cn.bpp.ion.remiges.tech": true,
		"orders": false, "appsx": false, "packetsx/1": false, "": false,
	} {
		if got := adminPath(path); got != want {
			t.Errorf("adminPath(%q) = %v, want %v", path, got, want)
		}
	}
}
