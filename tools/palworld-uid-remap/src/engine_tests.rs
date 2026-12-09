use std::collections::BTreeMap;
use std::fs::{self, File};

use tempfile::TempDir;
use uesave::games::palworld::Palworld;
use uesave::{
    FGuid, Header, MapEntry, PackageVersion, Properties, Property, PropertySchemas,
    PropertyTagDataPartial, PropertyTagPartial, Root, Save, SaveGameArchiveType, StructType,
    StructValue,
};

use super::*;

const A: &str = "00112233-4455-6677-8899-aabbccddeeff";
const B: &str = "11112233-4455-6677-8899-aabbccddeeff";
const INSTANCE: &str = "99112233-4455-6677-8899-aabbccddeeff";
const C: &str = "20112233-4455-6677-8899-aabbccddeeff";
const D: &str = "31112233-4455-6677-8899-aabbccddeeff";

type PalProperties = Properties<SaveGameArchiveType<Palworld>>;
type PalProperty = Property<SaveGameArchiveType<Palworld>>;

#[test]
fn rejects_case_fold_collisions() {
    let mut seen = BTreeMap::new();
    record_case_path(&mut seen, "Players/ABC.sav").unwrap();
    let error = record_case_path(&mut seen, "players/abc.sav").unwrap_err();
    assert!(matches!(error, RemapError::CaseCollision(_)));
}

#[test]
fn rejects_semantic_invariant_mismatch() {
    let before = BTreeMap::from([("Level.sav".to_owned(), "before".to_owned())]);
    let after = BTreeMap::from([("Level.sav".to_owned(), "after".to_owned())]);
    let error = verify_semantic_fingerprints(&before, &after).unwrap_err();
    assert!(matches!(error, RemapError::Gate(message) if message.contains("semantic invariant")));
}

#[test]
fn detects_input_mutation_between_manifests_and_cleans_stage() {
    let (temp, input, output) = world();
    let mutate = input.join("notes.bin");
    let mut options = RemapOptions::default();
    options.before_second_manifest = Some(Box::new(move |_| {
        fs::write(&mutate, b"changed-after-first-manifest").unwrap();
    }));
    let error = remap_world(&input, &output, &mapping(), &options).unwrap_err();
    assert!(matches!(error, RemapError::InputChanged));
    assert!(!output.exists());
    assert_eq!(stage_count(temp.path()), 0);
}

#[test]
fn staged_reparse_failure_prevents_publish_and_cleans_stage() {
    let (temp, input, output) = world();
    let mut options = RemapOptions::default();
    options.before_validation = Some(Box::new(|stage| {
        fs::write(stage.join("Players").join(player_name(B)), b"broken-gvas").unwrap();
    }));
    let error = remap_world(&input, &output, &mapping(), &options).unwrap_err();
    assert!(matches!(error, RemapError::Parse { .. }));
    assert!(!output.exists());
    assert_eq!(stage_count(temp.path()), 0);
}

#[test]
fn rejects_parseable_staged_level_with_non_uid_changes() {
    let (temp, input, output) = world();
    let mut options = RemapOptions::default();
    options.before_validation = Some(Box::new(|stage| {
        let level = stage.join("Level.sav");
        let mut save = parse_save(&level).unwrap();
        save.root.save_game_type.push_str("Changed");
        let mut file = File::create(level).unwrap();
        save.write_compressed(&mut file).unwrap();
    }));
    let error = remap_world(&input, &output, &mapping(), &options).unwrap_err();
    assert!(matches!(error, RemapError::Gate(message) if message.contains("semantic invariant")));
    assert!(!output.exists());
    assert_eq!(stage_count(temp.path()), 0);
}

#[test]
fn normalized_fingerprint_matches_sequential_string_replacement() {
    let (_temp, input, _output) = world();
    let mut save = parse_save(&input.join("Level.sav")).unwrap();
    // A starts inside the tail of the second mapping's source and straddles a
    // chunk boundary. Its higher-priority substitution consumes the overlap.
    let overlapping = "ccddeeff-0000-0000-0000-000000112233";
    let mapping = MappingSet::from_json(
        format!(r#"[{{"source_uid":"{A}","target_uid":"{B}"}},{{"source_uid":"{overlapping}","target_uid":"{D}"}}]"#).as_bytes(),
    )
    .unwrap();
    save.root.save_game_type = format!(
        "{}é{overlapping}-4455-6677-8899-aabbccddeeff {B} \"{D} {overlapping}",
        "x".repeat(8155)
    );
    save.extra = vec![0, 1, 255];
    let mut json = serde_json::to_string(&save.root).unwrap();
    for (index, (source, target)) in mapping.pairs().enumerate() {
        let placeholder = format!("<mapped-player-{index:04}>");
        json = json.replace(&source.to_string(), &placeholder);
        json = json.replace(&target.to_string(), &placeholder);
    }
    let mut expected = Sha256::new();
    expected.update(json.as_bytes());
    expected.update([0]);
    expected.update(&save.extra);
    assert_eq!(
        semantic_fingerprint(&save, &mapping).unwrap(),
        format!("{:x}", expected.finalize())
    );
}

#[test]
fn remaps_with_unrelated_player_saves_present() {
    let (temp, input, output) = world();
    for unrelated in [C, D] {
        write_player_for(
            &input.join("Players").join(player_name(unrelated)),
            unrelated,
            INSTANCE,
        );
    }
    let unrelated_before: Vec<_> = [C, D]
        .iter()
        .map(|uid| fs::read(input.join("Players").join(player_name(uid))).unwrap())
        .collect();

    let report = remap_world(&input, &output, &mapping(), &RemapOptions::default()).unwrap();

    for (uid, before) in [C, D].iter().zip(&unrelated_before) {
        assert_eq!(
            &fs::read(output.join("Players").join(player_name(uid))).unwrap(),
            before,
            "unrelated player save {uid} must be preserved byte for byte"
        );
    }
    assert!(output.join("Players").join(player_name(B)).is_file());
    assert!(!output.join("Players").join(player_name(A)).exists());
    let mut rewritten = report.rewritten_files.clone();
    rewritten.sort();
    let mut expected = vec!["Level.sav".to_owned(), format!("Players/{}", player_name(B))];
    expected.sort();
    assert_eq!(rewritten, expected);
    assert_eq!(stage_count(temp.path()), 0);
}

#[test]
fn rejects_unrelated_player_save_that_fails_to_parse() {
    let (_temp, input, output) = world();
    fs::write(
        input.join("Players").join(player_name(C)),
        b"not-a-gvas-save",
    )
    .unwrap();

    let error = remap_world(&input, &output, &mapping(), &RemapOptions::default()).unwrap_err();

    let expected_path = fs::canonicalize(input.join("Players").join(player_name(C))).unwrap();
    assert!(
        matches!(&error, RemapError::Parse { path, .. } if path == &expected_path),
        "unrelated player save must be parsed through its real path, got {error:?}"
    );
    assert!(!output.exists());
}

fn world() -> (TempDir, PathBuf, PathBuf) {
    let temp = TempDir::new().unwrap();
    let input = temp.path().join("world");
    let output = temp.path().join("output");
    fs::create_dir_all(input.join("Players")).unwrap();
    fs::write(input.join("notes.bin"), b"unchanged").unwrap();
    write_level(&input.join("Level.sav"));
    write_player(&input.join("Players").join(player_name(A)));
    (temp, input, output)
}

fn mapping() -> MappingSet {
    MappingSet::from_json(
        format!(r#"{{"source_uid":"{A}","target_uid":"{B}"}}"#).as_bytes(),
    )
    .unwrap()
}

fn write_player(path: &Path) {
    write_player_for(path, A, INSTANCE);
}

fn write_player_for(path: &Path, player_uid: &str, instance_id: &str) {
    let mut individual = PalProperties::default();
    individual.insert("PlayerUId", guid(player_uid));
    individual.insert("InstanceId", guid(instance_id));
    let mut save_data = PalProperties::default();
    save_data.insert("PlayerUId", guid(player_uid));
    save_data.insert(
        "IndividualId",
        Property::Struct(StructValue::Struct(individual)),
    );
    let mut root = PalProperties::default();
    root.insert("SaveData", Property::Struct(StructValue::Struct(save_data)));
    let mut schemas = PropertySchemas::new();
    schemas.record("SaveData".into(), struct_tag("Synthetic.SaveData"));
    schemas.record("SaveData.PlayerUId".into(), guid_tag());
    schemas.record(
        "SaveData.IndividualId".into(),
        struct_tag("Synthetic.IndividualId"),
    );
    schemas.record("SaveData.IndividualId.PlayerUId".into(), guid_tag());
    schemas.record("SaveData.IndividualId.InstanceId".into(), guid_tag());
    write(path, root, schemas);
}

fn write_level(path: &Path) {
    let mut key = PalProperties::default();
    key.insert("PlayerUId", guid(A));
    key.insert("InstanceId", guid(INSTANCE));
    let mut world = PalProperties::default();
    world.insert(
        "CharacterSaveParameterMap",
        Property::Map(vec![MapEntry {
            key: Property::Struct(StructValue::Struct(key)),
            value: Property::Struct(StructValue::Struct(PalProperties::default())),
        }]),
    );
    let mut root = PalProperties::default();
    root.insert("worldSaveData", Property::Struct(StructValue::Struct(world)));
    let mut schemas = PropertySchemas::new();
    schemas.record("worldSaveData".into(), struct_tag("Synthetic.World"));
    schemas.record(
        "worldSaveData.CharacterSaveParameterMap".into(),
        PropertyTagPartial {
            id: None,
            data: PropertyTagDataPartial::Map {
                key_type: Box::new(struct_data("Synthetic.CharacterKey")),
                value_type: Box::new(struct_data("Synthetic.CharacterValue")),
            },
        },
    );
    schemas.record(
        "worldSaveData.CharacterSaveParameterMap.PlayerUId".into(),
        guid_tag(),
    );
    schemas.record(
        "worldSaveData.CharacterSaveParameterMap.InstanceId".into(),
        guid_tag(),
    );
    write(path, root, schemas);
}

fn write(path: &Path, properties: PalProperties, schemas: PropertySchemas) {
    let save: Save<Palworld> = Save {
        header: Header {
            magic: u32::from_le_bytes(*b"GVAS"),
            save_game_version: 2,
            package_version: PackageVersion { ue4: 522, ue5: None },
            engine_version_major: 4,
            engine_version_minor: 27,
            engine_version_patch: 0,
            engine_version_build: 0,
            engine_version: "4.27.0".into(),
            custom_version: Some((3, vec![])),
        },
        schemas,
        root: Root {
            save_game_type: "SyntheticPalworldSave".into(),
            properties,
        },
        extra: vec![],
    };
    let mut file = File::create(path).unwrap();
    save.write(&mut file).unwrap();
    file.sync_all().unwrap();
}

fn guid(value: &str) -> PalProperty {
    Property::Struct(StructValue::Guid(FGuid::parse_str(value).unwrap()))
}

fn guid_tag() -> PropertyTagPartial {
    PropertyTagPartial {
        id: None,
        data: PropertyTagDataPartial::Struct {
            struct_type: StructType::Guid,
            id: FGuid::nil(),
        },
    }
}

fn struct_tag(name: &str) -> PropertyTagPartial {
    PropertyTagPartial {
        id: None,
        data: struct_data(name),
    }
}

fn struct_data(name: &str) -> PropertyTagDataPartial {
    PropertyTagDataPartial::Struct {
        struct_type: StructType::Struct(Some(name.to_owned())),
        id: FGuid::nil(),
    }
}

fn player_name(uid: &str) -> String {
    format!("{}.sav", uid.replace('-', "").to_uppercase())
}

fn stage_count(root: &Path) -> usize {
    root.read_dir()
        .unwrap()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().contains("palworld-uid-remap-stage"))
        .count()
}
