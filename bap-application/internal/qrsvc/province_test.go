package qrsvc

import "testing"

func TestProvinceByPostalCode(t *testing.T) {
	for pc, want := range map[string]string{
		"10270": "31", // Jakarta Pusat
		"16424": "32", // Depok
		"15111": "36", // Tangerang
		"42111": "36", // Serang
		"40135": "32", // Bandung
		"55281": "34", // Yogyakarta
		"60275": "35", // Surabaya
		"80361": "51", // Badung
		"77111": "65", // Tarakan
		"77311": "64", // Berau
		"91511": "76", // Mamuju
		"90111": "73", // Makassar
		"97711": "82", // Ternate
		"00000": "",
		"123":   "",
	} {
		if got := provinceByPostalCode(pc); got != want {
			t.Errorf("provinceByPostalCode(%s) = %q, want %q", pc, got, want)
		}
	}
}
