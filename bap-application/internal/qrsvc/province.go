package qrsvc

// provinceByPostalCode is the BPS province code (IONAddress.provinsiCode)
// for an Indonesian postal code, from its leading digits; "" when unknown.
// A delivery's END stop must carry provinsiCode at init (ION storefront
// pattern), and the QR checkout only asks the buyer for a postal code.
//
// Postal code ranges follow provinces closely but not exactly; the few
// three-digit ranges that cross a provincial border are listed first. It
// is a best effort for the QR checkout, not an address lookup.
func provinceByPostalCode(pc string) string {
	if len(pc) != 5 {
		return ""
	}
	if p, ok := provinceByPrefix3[pc[:3]]; ok {
		return p
	}
	return provinceByPrefix2[pc[:2]]
}

var provinceByPrefix3 = map[string]string{
	"421": "36", "422": "36", "423": "36", "424": "36", // Serang, Cilegon, Pandeglang, Lebak (Banten)
	"773": "64",                           // Berau (Kalimantan Timur); the rest of 77 is Kalimantan Utara
	"913": "76", "914": "76", "915": "76", // Polewali Mandar, Mamasa, Majene, Mamuju, Pasangkayu (Sulawesi Barat)
	"977": "82", "978": "82", // Ternate, Tidore, Halmahera (Maluku Utara)
	"984": "92", // Sorong, Raja Ampat (Papua Barat Daya)
	"988": "94", // Nabire
}

var provinceByPrefix2 = map[string]string{
	"10": "31", "11": "31", "12": "31", "13": "31", "14": "31", // DKI Jakarta
	"15": "36",                                                                                                 // Banten (Tangerang)
	"16": "32", "17": "32", "40": "32", "41": "32", "42": "32", "43": "32", "44": "32", "45": "32", "46": "32", // Jawa Barat
	"50": "33", "51": "33", "52": "33", "53": "33", "54": "33", "56": "33", "57": "33", "58": "33", "59": "33", // Jawa Tengah
	"55": "34",                                                                                                             // DI Yogyakarta
	"60": "35", "61": "35", "62": "35", "63": "35", "64": "35", "65": "35", "66": "35", "67": "35", "68": "35", "69": "35", // Jawa Timur
	"20": "12", "21": "12", "22": "12", // Sumatera Utara
	"23": "11", "24": "11", // Aceh
	"25": "13", "26": "13", "27": "13", // Sumatera Barat
	"28": "14",                         // Riau
	"29": "21",                         // Kepulauan Riau
	"30": "16", "31": "16", "32": "16", // Sumatera Selatan
	"33": "19",             // Kepulauan Bangka Belitung
	"34": "18", "35": "18", // Lampung
	"36": "15", "37": "15", // Jambi
	"38": "17", "39": "17", // Bengkulu
	"70": "63", "71": "63", "72": "63", // Kalimantan Selatan
	"73": "62", "74": "62", // Kalimantan Tengah
	"75": "64", "76": "64", // Kalimantan Timur
	"77": "65",             // Kalimantan Utara
	"78": "61", "79": "61", // Kalimantan Barat
	"80": "51", "81": "51", "82": "51", // Bali
	"83": "52", "84": "52", // Nusa Tenggara Barat
	"85": "53", "86": "53", "87": "53", // Nusa Tenggara Timur
	"90": "73", "91": "73", "92": "73", // Sulawesi Selatan
	"93": "74", // Sulawesi Tenggara
	"94": "72", // Sulawesi Tengah
	"95": "71", // Sulawesi Utara
	"96": "75", // Gorontalo
	"97": "81", // Maluku
	"98": "91", // Papua Barat
	"99": "94", // Papua
}
