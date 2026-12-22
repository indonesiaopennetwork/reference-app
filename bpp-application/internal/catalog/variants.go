package catalog

import (
	"encoding/json"
	"fmt"
	"reflect"
	"regexp"
	"strconv"
	"strings"
)

// Release 2 product variants (ION-R2-TRD-0003).
//
// A variant family is a set of sibling resources, one per concrete SKU (one
// colour/storage/RAM combination, say), each with its own offer and price.
// Every SKU carries, in resourceAttributes:
//
//	resourceStructure  "VARIANT"
//	variantFamilyId    the key shared by the whole family
//	isDefaultVariant   true on exactly one SKU: the one a buyer app shows first
//	variantGroups      the selection axes, e.g. [{id: color, name: {id: Warna, en: Color}}, ...],
//	                   the same (and in the same order) on every SKU of the family
//	variantValues      this SKU's choice on each axis, in group order:
//	                   [{option: color, code: black, value: {id: Hitam, en: Black}}, ...]
//
// A resource without variants is "PLAIN".

const (
	tradeResourceType = "ion:IONTradeResource"
	structurePlain    = "PLAIN"
	structureVariant  = "VARIANT"
)

var (
	variantGroupIDPattern = regexp.MustCompile(`^[a-z][A-Za-z0-9]*$`)
	variantCodePattern    = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
)

// WithResourceStructure gives Trade resource attributes (@type
// ion:IONTradeResource) the resourceStructure every Release 2 Trade catalogue
// pattern needs, when they have none: VARIANT for a resource that names a
// variantFamilyId, PLAIN otherwise. Anything else is returned unchanged.
func WithResourceStructure(raw json.RawMessage) json.RawMessage {
	var attrs map[string]any
	if len(raw) == 0 || json.Unmarshal(raw, &attrs) != nil || attrs == nil {
		return raw
	}
	if attrs["@type"] != tradeResourceType {
		return raw
	}
	if s, _ := attrs["resourceStructure"].(string); s != "" {
		return raw
	}
	attrs["resourceStructure"] = structurePlain
	if id, _ := attrs["variantFamilyId"].(string); strings.TrimSpace(id) != "" {
		attrs["resourceStructure"] = structureVariant
	}
	out, err := json.Marshal(attrs)
	if err != nil {
		return raw
	}
	return out
}

// VariantFamilyError lists every way a catalog's variant families break
// ION-R2-TRD-0003 (or the TradeResource schema's VARIANT fields). Such a
// catalog is not published: the network would refuse it.
type VariantFamilyError struct{ Problems []string }

func (e *VariantFamilyError) Error() string {
	return "variant families break ION-R2-TRD-0003: " + strings.Join(e.Problems, "; ")
}

// variantSKU is what the checks read from one VARIANT resource's attributes.
type variantSKU struct {
	id        string
	attrs     map[string]any
	familyID  string
	isDefault bool
	groups    []any // raw variantGroups, compared as a whole across the family
	groupIDs  []string
	values    []variantValue
}

type variantValue struct {
	option, code string
	value        map[string]any // LocalisedText {id, en}
}

// CheckVariants returns a *VariantFamilyError when a variant family of the
// catalogs breaks the Release 2 variant rule (ION-R2-TRD-0003), or nil:
//
//   - a VARIANT resource has variantFamilyId, isDefaultVariant, variantGroups
//     and variantValues (group ids and value codes in the schema's form);
//   - its group ids are unique, and its variantValues name each group once,
//     in group order;
//   - a value on a color/colour, size, storage or ram axis agrees with the
//     product's own attribute (physical.appearance.color, fashion.size,
//     electronics.storage, electronics.ram -- e.g. "12 GB");
//   - each family has exactly one default SKU, the same variantGroups on
//     every SKU, and no two SKUs with the same combination of codes.
//
// Resources are read as WithResourceStructure would publish them, so a
// resource with a variantFamilyId but no resourceStructure is a VARIANT.
func CheckVariants(catalogs ...Catalog) error {
	var problems []string
	for _, cat := range catalogs {
		var skus []*variantSKU
		for _, r := range cat.Resources {
			var attrs map[string]any
			if json.Unmarshal(WithResourceStructure(r.ResourceAttributes), &attrs) != nil || attrs == nil {
				continue
			}
			if attrs["@type"] != tradeResourceType || attrs["resourceStructure"] != structureVariant {
				continue
			}
			sku, skuProblems := readVariantSKU(r.ID, attrs)
			problems = append(problems, skuProblems...)
			if sku != nil {
				skus = append(skus, sku)
			}
		}
		problems = append(problems, checkFamilies(cat.ID, skus)...)
	}
	if len(problems) > 0 {
		return &VariantFamilyError{Problems: problems}
	}
	return nil
}

// readVariantSKU reads and checks one VARIANT resource on its own. sku is nil
// when the resource can't take part in the family checks (no family id).
func readVariantSKU(id string, attrs map[string]any) (sku *variantSKU, problems []string) {
	bad := func(format string, args ...any) {
		problems = append(problems, fmt.Sprintf("resource %s: ", id)+fmt.Sprintf(format, args...))
	}
	sku = &variantSKU{id: id, attrs: attrs}

	sku.familyID, _ = attrs["variantFamilyId"].(string)
	if strings.TrimSpace(sku.familyID) == "" {
		bad("variantFamilyId is required for a VARIANT resource")
	}
	def, isBool := attrs["isDefaultVariant"].(bool)
	if !isBool {
		bad("isDefaultVariant (true or false) is required for a VARIANT resource")
	}
	sku.isDefault = def

	sku.groups, _ = attrs["variantGroups"].([]any)
	if len(sku.groups) == 0 {
		bad("variantGroups is required for a VARIANT resource")
	}
	seen := map[string]bool{}
	for i, g := range sku.groups {
		gm, _ := g.(map[string]any)
		gid, _ := gm["id"].(string)
		if !variantGroupIDPattern.MatchString(gid) {
			bad("variantGroups[%d].id %q must be like color, storage or ram (a lower-case letter, then letters or digits)", i, gid)
		}
		if name, _ := gm["name"].(map[string]any); name == nil || name["id"] == nil {
			bad("variantGroups[%d] (%s) needs a name with an id (Bahasa Indonesia) text", i, gid)
		}
		if seen[gid] {
			bad("variantGroups has the group id %q twice", gid)
		}
		seen[gid] = true
		sku.groupIDs = append(sku.groupIDs, gid)
	}

	rawValues, _ := attrs["variantValues"].([]any)
	if len(rawValues) == 0 {
		bad("variantValues is required for a VARIANT resource")
	}
	var options []string
	for i, v := range rawValues {
		vm, _ := v.(map[string]any)
		val := variantValue{}
		val.option, _ = vm["option"].(string)
		val.code, _ = vm["code"].(string)
		val.value, _ = vm["value"].(map[string]any)
		if !variantCodePattern.MatchString(val.code) {
			bad("variantValues[%d].code %q must be lower-case letters and digits, joined by hyphens (e.g. black, 256gb)", i, val.code)
		}
		if val.value == nil || val.value["id"] == nil {
			bad("variantValues[%d] (%s) needs a value with an id (Bahasa Indonesia) text", i, val.option)
		}
		options = append(options, val.option)
		sku.values = append(sku.values, val)

		if canonical, ok := canonicalAxisValue(attrs, strings.ToLower(val.option)); ok && !localisedMatches(val.value, canonical) {
			bad("variantValues[%d] (%s) says %s, but the product's %s is %q", i, val.option, describeLocalised(val.value), val.option, canonical)
		}
	}
	if len(sku.groupIDs) > 0 && len(options) > 0 && !reflect.DeepEqual(sku.groupIDs, options) {
		bad("variantValues options [%s] must name each variantGroups id once, in group order [%s]",
			strings.Join(options, ", "), strings.Join(sku.groupIDs, ", "))
	}

	if strings.TrimSpace(sku.familyID) == "" {
		return nil, problems
	}
	return sku, problems
}

// checkFamilies runs the family-wide checks over a catalog's VARIANT SKUs.
func checkFamilies(catalogID string, skus []*variantSKU) (problems []string) {
	var order []string
	families := map[string][]*variantSKU{}
	for _, s := range skus {
		if _, ok := families[s.familyID]; !ok {
			order = append(order, s.familyID)
		}
		families[s.familyID] = append(families[s.familyID], s)
	}
	for _, fid := range order {
		members := families[fid]
		bad := func(format string, args ...any) {
			problems = append(problems, fmt.Sprintf("catalog %s, variant family %s: ", catalogID, fid)+fmt.Sprintf(format, args...))
		}

		var defaults []string
		for _, s := range members {
			if s.isDefault {
				defaults = append(defaults, s.id)
			}
		}
		switch len(defaults) {
		case 1:
		case 0:
			bad("no default SKU (exactly one needs isDefaultVariant true)")
		default:
			bad("%d default SKUs (%s); exactly one may have isDefaultVariant true", len(defaults), strings.Join(defaults, ", "))
		}

		for _, s := range members[1:] {
			if !reflect.DeepEqual(s.groups, members[0].groups) {
				bad("resource %s has different variantGroups from %s (every SKU needs the same groups, names and order)", s.id, members[0].id)
			}
		}

		byKey := map[string]string{}
		for _, s := range members {
			key := combinationKey(s.values)
			if first, dup := byKey[key]; dup {
				bad("resources %s and %s are the same combination (%s)", first, s.id, key)
				continue
			}
			byKey[key] = s.id
		}
	}
	return problems
}

// combinationKey is a SKU's option=code pairs, lower-cased, joined by "|".
func combinationKey(values []variantValue) string {
	parts := make([]string, len(values))
	for i, v := range values {
		parts[i] = strings.ToLower(v.option) + "=" + strings.ToLower(v.code)
	}
	return strings.Join(parts, "|")
}

// canonicalAxisValue is the product attribute a variant axis must agree with:
// color/colour → physical.appearance.color, size → fashion.size, storage and
// ram → electronics.storage / electronics.ram as "<unitQuantity> <unitText>".
// ok is false for any other axis, or when the product doesn't state it.
func canonicalAxisValue(attrs map[string]any, axis string) (string, bool) {
	switch axis {
	case "color", "colour":
		return stringAt(attrs, "physical", "appearance", "color")
	case "size":
		return stringAt(attrs, "fashion", "size")
	case "storage", "ram":
		elec, _ := attrs["electronics"].(map[string]any)
		q, _ := elec[axis].(map[string]any)
		if q == nil {
			return "", false
		}
		qty, okQ := q["unitQuantity"]
		text, okT := q["unitText"]
		if !okQ || !okT {
			return "", false
		}
		return plain(qty) + " " + plain(text), true
	}
	return "", false
}

// stringAt is the value at path, as text, when there is one.
func stringAt(m map[string]any, path ...string) (string, bool) {
	var cur any = m
	for _, k := range path {
		obj, _ := cur.(map[string]any)
		if obj == nil {
			return "", false
		}
		if cur, _ = obj[k]; cur == nil {
			return "", false
		}
	}
	return plain(cur), true
}

// plain formats a JSON value the way the rule's sprintf("%v") does: numbers
// without a trailing ".0" (8, 12, 1.5).
func plain(v any) string {
	if f, ok := v.(float64); ok {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	return fmt.Sprint(v)
}

// localisedMatches reports whether the id or en text of a LocalisedText value
// equals canonical, ignoring case and surrounding spaces.
func localisedMatches(value map[string]any, canonical string) bool {
	want := normaliseVariantText(canonical)
	for _, k := range []string{"id", "en"} {
		if v, ok := value[k]; ok && v != nil && normaliseVariantText(plain(v)) == want {
			return true
		}
	}
	return false
}

func normaliseVariantText(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func describeLocalised(value map[string]any) string {
	var parts []string
	for _, k := range []string{"id", "en"} {
		if v, ok := value[k]; ok && v != nil {
			parts = append(parts, fmt.Sprintf("%q", plain(v)))
		}
	}
	if len(parts) == 0 {
		return "nothing"
	}
	return strings.Join(parts, " / ")
}
