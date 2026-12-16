package gvas

import (
	"errors"
	"fmt"
)

var typeHints = map[string]string{
	".worldSaveData.CharacterContainerSaveData.Key":                                                                    "StructProperty",
	".worldSaveData.CharacterSaveParameterMap.Key":                                                                     "StructProperty",
	".worldSaveData.CharacterSaveParameterMap.Value":                                                                   "StructProperty",
	".worldSaveData.FoliageGridSaveDataMap.Key":                                                                        "StructProperty",
	".worldSaveData.FoliageGridSaveDataMap.Value.ModelMap.Value":                                                       "StructProperty",
	".worldSaveData.FoliageGridSaveDataMap.Value.ModelMap.Value.InstanceDataMap.Key":                                   "StructProperty",
	".worldSaveData.FoliageGridSaveDataMap.Value.ModelMap.Value.InstanceDataMap.Value":                                 "StructProperty",
	".worldSaveData.FoliageGridSaveDataMap.Value":                                                                      "StructProperty",
	".worldSaveData.ItemContainerSaveData.Key":                                                                         "StructProperty",
	".worldSaveData.MapObjectSaveData.MapObjectSaveData.ConcreteModel.ModuleMap.Value":                                 "StructProperty",
	".worldSaveData.MapObjectSaveData.MapObjectSaveData.Model.EffectMap.Value":                                         "StructProperty",
	".worldSaveData.MapObjectSpawnerInStageSaveData.Key":                                                               "StructProperty",
	".worldSaveData.MapObjectSpawnerInStageSaveData.Value":                                                             "StructProperty",
	".worldSaveData.MapObjectSpawnerInStageSaveData.Value.SpawnerDataMapByLevelObjectInstanceId.Key":                   "Guid",
	".worldSaveData.MapObjectSpawnerInStageSaveData.Value.SpawnerDataMapByLevelObjectInstanceId.Value":                 "StructProperty",
	".worldSaveData.MapObjectSpawnerInStageSaveData.Value.SpawnerDataMapByLevelObjectInstanceId.Value.ItemMap.Value":   "StructProperty",
	".worldSaveData.WorkSaveData.WorkSaveData.WorkAssignMap.Value":                                                     "StructProperty",
	".worldSaveData.BaseCampSaveData.Key":                                                                              "Guid",
	".worldSaveData.BaseCampSaveData.Value":                                                                            "StructProperty",
	".worldSaveData.BaseCampSaveData.Value.ModuleMap.Value":                                                            "StructProperty",
	".worldSaveData.ItemContainerSaveData.Value":                                                                       "StructProperty",
	".worldSaveData.CharacterContainerSaveData.Value":                                                                  "StructProperty",
	".worldSaveData.GroupSaveDataMap.Key":                                                                              "Guid",
	".worldSaveData.GroupSaveDataMap.Value":                                                                            "StructProperty",
	".worldSaveData.EnemyCampSaveData.EnemyCampStatusMap.Value":                                                        "StructProperty",
	".worldSaveData.DungeonSaveData.DungeonSaveData.MapObjectSaveData.MapObjectSaveData.Model.EffectMap.Value":         "StructProperty",
	".worldSaveData.DungeonSaveData.DungeonSaveData.MapObjectSaveData.MapObjectSaveData.ConcreteModel.ModuleMap.Value": "StructProperty",
	".worldSaveData.InvaderSaveData.Key":                                                                               "Guid",
	".worldSaveData.InvaderSaveData.Value":                                                                             "StructProperty",
	".worldSaveData.OilrigSaveData.OilrigMap.Value":                                                                    "StructProperty",
	".worldSaveData.SupplySaveData.SupplyInfos.Key":                                                                    "Guid",
	".worldSaveData.SupplySaveData.SupplyInfos.Value":                                                                  "StructProperty",
	".worldSaveData.GuildExtraSaveDataMap.Key":                                                                         "Guid",
	".worldSaveData.GuildExtraSaveDataMap.Value":                                                                       "StructProperty",
	".worldSaveData.EnemyCampSaveData.EnemyCampStatusMap.Value.TreasureBoxInfoMapBySpawnerName.Value":                  "StructProperty",
	".worldSaveData.DungeonSaveData.DungeonSaveData.RewardSaveDataMap.Key":                                             "Guid",
	".worldSaveData.DungeonSaveData.DungeonSaveData.RewardSaveDataMap.Value":                                           "StructProperty",
	".SaveData.Local_MaxFriendshipPalIds.Key":                                                                          "StructProperty",
	".SaveData.Local_MaxFriendshipPalIds.Value":                                                                        "StructProperty",
	".worldSaveData.InvaderDeclarationSaveData.ValidatedStartPointIds.StructProperty":                                  "Guid",
}

// Legacy GVAS tags (used by the supported Palworld saves) put the size and
// array index before type-specific metadata. The size covers only the value.
type legacyTag struct {
	typeName   string
	size       uint32
	structType string
	structID   string
	innerType  string // array/set element type or map key type
	valueType  string // map value type
	enumType   string
	boolValue  bool
	id         any
}

func (r *Reader) readLegacyTag() (legacyTag, error) {
	var tag legacyTag
	var err error
	if tag.typeName, err = r.FString(); err != nil {
		return tag, err
	}
	if tag.size, err = r.U32(); err != nil {
		return tag, err
	}
	if err := r.Skip(4); err != nil { // static array index
		return tag, err
	}
	switch tag.typeName {
	case "StructProperty":
		if tag.structType, err = r.FString(); err == nil {
			tag.structID, err = r.GUID()
		}
	case "BoolProperty":
		tag.boolValue, err = r.Bool()
	case "ByteProperty", "EnumProperty":
		tag.enumType, err = r.FString()
	case "ArrayProperty", "SetProperty":
		tag.innerType, err = r.FString()
	case "MapProperty":
		if tag.innerType, err = r.FString(); err == nil {
			tag.valueType, err = r.FString()
		}
	}
	if err != nil {
		return tag, err
	}
	// Types without specialized legacy metadata use the common GUID field,
	// including unimplemented types like TextProperty and DelegateProperty.
	tag.id, err = r.OptionalGUID()
	return tag, err
}

const maxPropertyDepth = 64

func (r *Reader) PropertiesUntilEnd(path string) (map[string]any, error) {
	if r.depth >= maxPropertyDepth {
		return nil, fmt.Errorf("property nesting exceeds %d levels", maxPropertyDepth)
	}
	r.depth++
	defer func() { r.depth-- }()
	if r.state == nil {
		r.state = &readState{}
	}

	props := map[string]any{}
	for {
		if r.EOF() {
			return nil, fmt.Errorf("unexpected EOF while reading properties at %s", path)
		}
		offset := r.baseOffset + r.pos
		name, err := r.FString()
		if err != nil {
			return nil, err
		}
		if name == "None" {
			return props, nil
		}
		propertyPath := path + "." + name
		tag, err := r.readLegacyTag()
		if err != nil {
			return nil, fmt.Errorf("%s tag: %w", propertyPath, err)
		}
		payload, err := r.payload(tag.size)
		if err != nil {
			return nil, fmt.Errorf("%s (%s): %w", propertyPath, tag.typeName, err)
		}
		if skip := r.state.options.SkipProperty; skip != nil && skip(propertyPath) {
			continue
		}

		warningStart := len(r.state.warnings)
		prop, err := payload.decodeProperty(tag, propertyPath)
		if err != nil {
			var unsupported *unsupportedProperty
			if !errors.As(err, &unsupported) {
				return nil, fmt.Errorf("%s (%s): %w", propertyPath, tag.typeName, err)
			}
			// A discarded container may already have produced child warnings.
			// Retain the one warning that explains why the container is absent.
			clear(r.state.warnings[warningStart:])
			r.state.warnings = r.state.warnings[:warningStart]
			code := "unsupported_property"
			if unsupported.structType != "" {
				code = "unsupported_struct"
			}
			r.state.warnings = append(r.state.warnings, Warning{
				Code: code, Path: propertyPath, PropertyType: tag.typeName,
				StructType: unsupported.structType, Offset: offset, Size: tag.size,
				Message: unsupported.Error(),
			})
			continue
		}
		if !payload.EOF() {
			return nil, fmt.Errorf("%s (%s): %d payload bytes unread", propertyPath, tag.typeName, payload.Remaining())
		}
		props[name] = prop
	}
}

type unsupportedProperty struct {
	structType string
	detail     string
}

func (e *unsupportedProperty) Error() string { return e.detail }

func (r *Reader) decodeProperty(tag legacyTag, path string) (map[string]any, error) {
	prop := map[string]any{"type": tag.typeName, "id": tag.id}
	var value any
	var err error
	switch tag.typeName {
	case "StructProperty":
		prop["struct_type"] = tag.structType
		prop["struct_id"] = tag.structID
		value, err = r.structValue(tag.structType, path, true)
	case "IntProperty", "FixedPoint64Property":
		var n int32
		n, err = r.I32()
		value = int(n)
	case "Int8Property":
		var n byte
		n, err = r.Byte()
		value = int(int8(n))
	case "UInt16Property":
		var n uint16
		n, err = r.U16()
		value = int(n)
	case "UInt32Property":
		var n uint32
		n, err = r.U32()
		value = uint(n)
	case "UInt64Property":
		value, err = r.U64()
	case "Int64Property":
		value, err = r.I64()
	case "FloatProperty":
		value, err = r.Float()
	case "DoubleProperty":
		value, err = r.Double()
	case "StrProperty", "NameProperty", "ObjectProperty":
		value, err = r.FString()
	case "BoolProperty":
		value = tag.boolValue
	case "ByteProperty", "EnumProperty":
		var enumValue any
		if tag.typeName == "ByteProperty" && tag.enumType == "None" {
			enumValue, err = r.Byte()
		} else {
			enumValue, err = r.FString()
		}
		value = map[string]any{"type": tag.enumType, "value": enumValue}
	case "ArrayProperty":
		prop["array_type"] = tag.innerType
		if tag.innerType == "ByteProperty" && (path == ".worldSaveData.CharacterSaveParameterMap.Value.RawData" ||
			path == ".worldSaveData.BaseCampSaveData.Value.RawData") {
			value, err = r.decodeByteArrayRawData(path)
			prop["custom_type"] = path
		} else {
			value, err = r.arrayProperty(tag.innerType, path)
		}
	case "MapProperty":
		prop, err = r.mapProperty(tag, path)
		if err != nil {
			return nil, err
		}
		if path == ".worldSaveData.GroupSaveDataMap" {
			decodeGroupSaveDataMap(prop, path)
		}
		return prop, nil
	case "SetProperty":
		prop["element_type"] = tag.innerType
		value, err = r.setProperty(tag.innerType, path)
	default:
		return nil, &unsupportedProperty{detail: fmt.Sprintf("unsupported property type %q", tag.typeName)}
	}
	if err != nil {
		return nil, err
	}
	prop["value"] = value
	return prop, nil
}

func (r *Reader) structValue(structType string, path string, bounded bool) (any, error) {
	switch structType {
	case "Vector":
		return r.Vector()
	case "Quat":
		return r.Quat()
	case "Rotator":
		return r.Vector()
	case "DateTime":
		return r.U64()
	case "Guid":
		return r.GUID()
	case "LinearColor":
		red, err := r.Float()
		if err != nil {
			return nil, err
		}
		green, err := r.Float()
		if err != nil {
			return nil, err
		}
		blue, err := r.Float()
		if err != nil {
			return nil, err
		}
		alpha, err := r.Float()
		if err != nil {
			return nil, err
		}
		return map[string]any{"r": red, "g": green, "b": blue, "a": alpha}, nil
	default:
		// Many game-defined structs are ordinary tagged property lists. A
		// new native struct need not follow that layout. Try the tagged form
		// only within the containing property's slice.
		value, err := r.PropertiesUntilEnd(path)
		if err == nil && bounded && !r.EOF() {
			// UE may append fields to a game-defined struct without changing
			// the tagged-property terminator. The containing property already
			// bounds this reader, so preserve those bytes instead of making
			// the whole GVAS unreadable. Primitive properties continue to
			// enforce their exact payload sizes.
			value["trailing_unparsed_data"] = intsFromBytes(mustReadRest(r))
		}
		if err != nil && structType != "" && structType != "StructProperty" &&
			path != ".worldSaveData" && path != ".SaveData" {
			return nil, &unsupportedProperty{
				structType: structType,
				detail:     fmt.Sprintf("cannot decode struct %q as tagged properties: %v", structType, err),
			}
		}
		return value, err
	}
}

func (r *Reader) Vector() (map[string]any, error) {
	x, err := r.Double()
	if err != nil {
		return nil, err
	}
	y, err := r.Double()
	if err != nil {
		return nil, err
	}
	z, err := r.Double()
	if err != nil {
		return nil, err
	}
	return map[string]any{"x": x, "y": y, "z": z}, nil
}

func (r *Reader) Quat() (map[string]any, error) {
	x, err := r.Double()
	if err != nil {
		return nil, err
	}
	y, err := r.Double()
	if err != nil {
		return nil, err
	}
	z, err := r.Double()
	if err != nil {
		return nil, err
	}
	w, err := r.Double()
	if err != nil {
		return nil, err
	}
	return map[string]any{"x": x, "y": y, "z": z, "w": w}, nil
}

func (r *Reader) Transform() (map[string]any, error) {
	rotation, err := r.Quat()
	if err != nil {
		return nil, err
	}
	translation, err := r.Vector()
	if err != nil {
		return nil, err
	}
	scale, err := r.Vector()
	if err != nil {
		return nil, err
	}
	return map[string]any{"rotation": rotation, "translation": translation, "scale3d": scale}, nil
}

func (r *Reader) arrayProperty(arrayType, path string) (map[string]any, error) {
	count, err := r.U32()
	if err != nil {
		return nil, err
	}
	if count > 10_000_000 {
		return nil, fmt.Errorf("array count is unreasonable: %d", count)
	}
	if arrayType == "StructProperty" {
		propName, err := r.FString()
		if err != nil {
			return nil, err
		}
		tag, err := r.readLegacyTag()
		if err != nil {
			return nil, err
		}
		if tag.typeName != "StructProperty" {
			return nil, fmt.Errorf("expected inner StructProperty tag, got %q", tag.typeName)
		}
		elements, err := r.payload(tag.size)
		if err != nil {
			return nil, err
		}
		if err := elements.checkCount("struct array", count); err != nil {
			return nil, err
		}
		values := make([]any, 0, min(count, maxPreallocCount))
		elementPath := path + "." + propName
		for range count {
			v, err := elements.structValue(tag.structType, elementPath, false)
			if err != nil {
				return nil, err
			}
			values = append(values, v)
		}
		if !elements.EOF() {
			return nil, fmt.Errorf("struct array: %d element bytes unread", elements.Remaining())
		}
		return map[string]any{
			"prop_name": propName, "prop_type": tag.typeName, "type_name": tag.structType,
			"id": tag.structID, "values": values,
		}, nil
	}
	values, err := r.arrayValue(arrayType, count)
	if err != nil {
		return nil, err
	}
	return map[string]any{"values": values}, nil
}

func (r *Reader) arrayValue(arrayType string, count uint32) ([]any, error) {
	if err := r.checkCount("array", count); err != nil {
		return nil, err
	}
	if arrayType == "ByteProperty" {
		if uint64(count) != uint64(r.Remaining()) {
			return nil, fmt.Errorf("byte array count %d does not match the %d payload bytes remaining", count, r.Remaining())
		}
		data, err := r.Read(int(count))
		if err != nil {
			return nil, err
		}
		values := make([]any, count)
		for i, b := range data {
			values[i] = int(b)
		}
		return values, nil
	}
	values := make([]any, 0, min(count, maxPreallocCount))
	for range count {
		var v any
		var err error
		switch arrayType {
		case "EnumProperty", "NameProperty", "StrProperty":
			v, err = r.FString()
		case "Guid":
			v, err = r.GUID()
		case "IntProperty":
			var n int32
			n, err = r.I32()
			v = int(n)
		case "UInt32Property":
			var n uint32
			n, err = r.U32()
			v = uint(n)
		case "Int64Property":
			v, err = r.I64()
		case "FloatProperty":
			v, err = r.Float()
		case "BoolProperty":
			v, err = r.Bool()
		default:
			return nil, &unsupportedProperty{detail: fmt.Sprintf("unknown array element type %q", arrayType)}
		}
		if err != nil {
			return nil, err
		}
		values = append(values, v)
	}
	return values, nil
}

func (r *Reader) setProperty(elemType, path string) ([]any, error) {
	if _, err := r.U32(); err != nil {
		return nil, err
	}
	count, err := r.U32()
	if err != nil {
		return nil, err
	}
	if err := r.checkCount("set", count); err != nil {
		return nil, err
	}
	values := make([]any, 0, min(count, maxPreallocCount))
	valuePath := path + ".Value"
	for range count {
		value, err := r.propValue(elemType, "", valuePath)
		if err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, nil
}

func (r *Reader) mapProperty(tag legacyTag, path string) (map[string]any, error) {
	keyType, valueType := tag.innerType, tag.valueType
	if _, err := r.U32(); err != nil {
		return nil, err
	}
	count, err := r.U32()
	if err != nil {
		return nil, err
	}
	if count > 10_000_000 {
		return nil, fmt.Errorf("map count is unreasonable: %d", count)
	}
	if err := r.checkCount("map", count); err != nil {
		return nil, err
	}
	keyStructType := ""
	valueStructType := ""
	keyPath, valuePath := path+".Key", path+".Value"
	if keyType == "StructProperty" {
		keyStructType = hintOr(keyPath, "Guid")
	}
	if valueType == "StructProperty" {
		valueStructType = hintOr(valuePath, "StructProperty")
	}
	values := make([]any, 0, min(count, maxPreallocCount))
	for range count {
		key, err := r.propValue(keyType, keyStructType, keyPath)
		if err != nil {
			return nil, err
		}
		value, err := r.propValue(valueType, valueStructType, valuePath)
		if err != nil {
			return nil, err
		}
		values = append(values, map[string]any{"key": key, "value": value})
	}
	return map[string]any{
		"key_type":          keyType,
		"value_type":        valueType,
		"key_struct_type":   keyStructType,
		"value_struct_type": valueStructType,
		"id":                tag.id,
		"type":              tag.typeName,
		"value":             values,
	}, nil
}

func (r *Reader) propValue(typeName string, structTypeName string, path string) (any, error) {
	switch typeName {
	case "StructProperty":
		return r.structValue(structTypeName, path, false)
	case "EnumProperty", "NameProperty", "StrProperty":
		return r.FString()
	case "IntProperty":
		v, err := r.I32()
		return int(v), err
	case "UInt32Property":
		v, err := r.U32()
		return uint(v), err
	case "Int64Property":
		return r.I64()
	case "BoolProperty":
		return r.Bool()
	case "Guid":
		return r.GUID()
	default:
		return nil, &unsupportedProperty{detail: fmt.Sprintf("unknown property value type %q at %q", typeName, path)}
	}
}

func hintOr(path, fallback string) string {
	if v, ok := typeHints[path]; ok {
		return v
	}
	return fallback
}
