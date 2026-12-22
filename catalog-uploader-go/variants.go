package main

import (
	"regexp"
	"strconv"
	"strings"
)

// Product variants (ION Release 2, rule ION-R2-TRD-0003).
//
// Rows with the same variant_family_id are the SKUs of one family -- one row
// (one resource and one offer, with its own price) per combination. The
// variant_color, variant_size, variant_storage and variant_ram columns hold
// each SKU's choice ("Black", "M", "256 GB", "8 GB"), and is_default_variant
// marks the SKU a buyer app shows first (exactly one per family). Every SKU
// of a family gets the same variantGroups: the axes any row of the family
// fills, in the order color, size, storage, ram. The product's own attribute
// is set from the choice (physical.appearance.color, fashion.size,
// electronics.storage, electronics.ram) so the two always agree.

// variantAxis is one selection axis the CSV can carry.
type variantAxis struct {
	id, column     string
	nameID, nameEN string // the group's name in Bahasa Indonesia and English
}

var variantAxes = []variantAxis{
	{"color", "variant_color", "Warna", "Color"},
	{"size", "variant_size", "Ukuran", "Size"},
	{"storage", "variant_storage", "Penyimpanan", "Storage"},
	{"ram", "variant_ram", "Memori", "Memory"},
}

// variantRow is what one CSV row says about its variant family.
type variantRow struct {
	familyID  string
	isDefault bool
	choices   map[string]string // axis id -> the SKU's value, e.g. "ram" -> "8 GB"
}

func readVariantRow(get func(string) string) variantRow {
	row := variantRow{familyID: strings.TrimSpace(get("variant_family_id")), choices: map[string]string{}}
	switch strings.ToLower(strings.TrimSpace(get("is_default_variant"))) {
	case "true", "yes", "y", "1":
		row.isDefault = true
	}
	for _, a := range variantAxes {
		if v := strings.TrimSpace(get(a.column)); v != "" {
			row.choices[a.id] = v
		}
	}
	return row
}

var nonCodeChars = regexp.MustCompile(`[^a-z0-9]+`)

// variantCode is a value's language-independent code: lower case, with runs
// of other characters as one hyphen ("256 GB" -> "256-gb").
func variantCode(value string) string {
	return strings.Trim(nonCodeChars.ReplaceAllString(strings.ToLower(value), "-"), "-")
}

// quantityOf reads "256 GB" (or "256GB") as {unitQuantity: 256, unitText: "GB"}.
func quantityOf(value string) (map[string]any, bool) {
	v := strings.TrimSpace(value)
	i := 0
	for i < len(v) && (v[i] >= '0' && v[i] <= '9' || v[i] == '.') {
		i++
	}
	n, err := strconv.ParseFloat(v[:i], 64)
	unit := strings.TrimSpace(v[i:])
	if err != nil || unit == "" {
		return nil, false
	}
	return map[string]any{"unitQuantity": n, "unitText": unit}, true
}

// applyVariants gives the resource attributes of the rows their
// resourceStructure (PLAIN, or VARIANT for a family member) and, for family
// members, the variant fields and matching product attributes.
func applyVariants(rows []variantRow, attrs []map[string]any) {
	// The axes each family uses: any its rows fill, in variantAxes order.
	used := map[string]map[string]bool{}
	for _, r := range rows {
		if r.familyID == "" {
			continue
		}
		if used[r.familyID] == nil {
			used[r.familyID] = map[string]bool{}
		}
		for id := range r.choices {
			used[r.familyID][id] = true
		}
	}
	for i, r := range rows {
		a := attrs[i]
		if r.familyID == "" {
			a["resourceStructure"] = "PLAIN"
			continue
		}
		a["resourceStructure"] = "VARIANT"
		a["variantFamilyId"] = r.familyID
		a["isDefaultVariant"] = r.isDefault
		var groups, values []map[string]any
		for _, axis := range variantAxes {
			if !used[r.familyID][axis.id] {
				continue
			}
			groups = append(groups, map[string]any{"id": axis.id, "name": map[string]any{"id": axis.nameID, "en": axis.nameEN}})
			v, ok := r.choices[axis.id]
			if !ok {
				continue // left out: the BPP names the row that misses an axis
			}
			code := variantCode(v)
			if axis.id == "storage" || axis.id == "ram" {
				code = strings.ReplaceAll(code, "-", "") // "256 GB" -> "256gb", as in ION's examples
			}
			values = append(values, map[string]any{"option": axis.id, "code": code, "value": map[string]any{"id": v, "en": v}})
			setAxisAttribute(a, axis.id, v)
		}
		a["variantGroups"] = groups
		a["variantValues"] = values
	}
}

// setAxisAttribute sets the product attribute a variant axis must agree with.
func setAxisAttribute(a map[string]any, axis, value string) {
	sub := func(key string) map[string]any {
		m, _ := a[key].(map[string]any)
		if m == nil {
			m = map[string]any{}
			a[key] = m
		}
		return m
	}
	switch axis {
	case "color":
		phys := sub("physical")
		app, _ := phys["appearance"].(map[string]any)
		if app == nil {
			app = map[string]any{}
			phys["appearance"] = app
		}
		app["color"] = value
	case "size":
		sub("fashion")["size"] = value
		if _, ok := a["crc"]; !ok {
			a["crc"] = "TRC-fashion"
		}
	case "storage", "ram":
		if q, ok := quantityOf(value); ok {
			sub("electronics")[axis] = q
		}
		if _, ok := a["crc"]; !ok {
			a["crc"] = "TRC-electronics"
		}
	}
}
