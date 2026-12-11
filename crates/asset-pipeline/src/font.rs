use crate::{Result, err};
use serde::Serialize;
use std::collections::BTreeSet;

pub const WOFF2_UPLOAD_MAX_BYTES: usize = 2_000_000;
pub const WOFF2_DELIVERY_MAX_BYTES: usize = 256_000;
pub const WOFF2_MAX_SFNT_BYTES: u32 = 2 * 1024 * 1024;
pub const WOFF2_MAX_META_BYTES: u32 = 256 * 1024;
const WOFF2_HEADER_BYTES: usize = 48;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFacts {
    pub num_tables: u16,
    pub sfnt_bytes: u32,
    pub compressed_bytes: u32,
    pub delivery_bytes: u32,
}

fn corrupt(detail: impl ToString) -> crate::AssetError {
    err("E_ASSET_CORRUPT", detail)
}

fn u16_at(bytes: &[u8], offset: usize) -> Result<u16> {
    Ok(u16::from_be_bytes(
        bytes
            .get(offset..offset + 2)
            .ok_or_else(|| corrupt("truncated WOFF2 header"))?
            .try_into()
            .map_err(corrupt)?,
    ))
}

fn u32_at(bytes: &[u8], offset: usize) -> Result<u32> {
    Ok(u32::from_be_bytes(
        bytes
            .get(offset..offset + 4)
            .ok_or_else(|| corrupt("truncated WOFF2 header"))?
            .try_into()
            .map_err(corrupt)?,
    ))
}

fn base128(bytes: &[u8], offset: &mut usize) -> Result<u32> {
    let mut value = 0u32;
    for index in 0..5 {
        let byte = *bytes
            .get(*offset)
            .ok_or_else(|| corrupt("truncated WOFF2 base128 length"))?;
        *offset += 1;
        if index == 0 && byte == 0x80 {
            return Err(corrupt("non-canonical WOFF2 base128 length"));
        }
        if value & 0xfe00_0000 != 0 {
            return Err(corrupt("WOFF2 base128 length overflow"));
        }
        value = (value << 7) | u32::from(byte & 0x7f);
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err(corrupt("unterminated WOFF2 base128 length"))
}

fn known_tag(index: u8) -> Option<[u8; 4]> {
    const TAGS: [[u8; 4]; 63] = [
        *b"cmap", *b"head", *b"hhea", *b"hmtx", *b"maxp", *b"name", *b"OS/2", *b"post", *b"cvt ",
        *b"fpgm", *b"glyf", *b"loca", *b"prep", *b"CFF ", *b"VORG", *b"EBDT", *b"EBLC", *b"gasp",
        *b"hdmx", *b"kern", *b"LTSH", *b"PCLT", *b"VDMX", *b"vhea", *b"vmtx", *b"BASE", *b"GDEF",
        *b"GPOS", *b"GSUB", *b"EBSC", *b"JSTF", *b"MATH", *b"CBDT", *b"CBLC", *b"COLR", *b"CPAL",
        *b"SVG ", *b"sbix", *b"acnt", *b"avar", *b"bdat", *b"bloc", *b"bsln", *b"cvar", *b"fdsc",
        *b"feat", *b"fmtx", *b"fvar", *b"gvar", *b"hsty", *b"just", *b"lcar", *b"mort", *b"morx",
        *b"opbd", *b"prop", *b"trak", *b"Zapf", *b"Silf", *b"Glat", *b"Gloc", *b"Feat", *b"Sill",
    ];
    TAGS.get(usize::from(index)).copied()
}

fn validate_auxiliary_region(
    bytes_len: usize,
    offset: u32,
    length: u32,
    compressed_end: usize,
    name: &str,
) -> Result<()> {
    if length == 0 {
        if offset != 0 {
            return Err(corrupt(format!("WOFF2 {name} offset without data")));
        }
        return Ok(());
    }
    let start = usize::try_from(offset).map_err(corrupt)?;
    let end = start
        .checked_add(usize::try_from(length).map_err(corrupt)?)
        .filter(|end| *end <= bytes_len)
        .ok_or_else(|| corrupt(format!("WOFF2 {name} data out of bounds")))?;
    if start < compressed_end || start % 4 != 0 || end <= start {
        return Err(corrupt(format!("WOFF2 {name} data overlaps its directory")));
    }
    Ok(())
}

/// Validate the bounded WOFF2 container and variable table directory without Brotli allocation.
pub fn validate_embedded_woff2(bytes: &[u8]) -> Result<FontFacts> {
    if bytes.len() < WOFF2_HEADER_BYTES {
        return Err(corrupt("truncated WOFF2 header"));
    }
    if bytes.len() > WOFF2_DELIVERY_MAX_BYTES {
        return Err(err("E_ASSET_TOO_LARGE", "WOFF2 delivery byte bound"));
    }
    if u32_at(bytes, 0)? != 0x774f_4632 {
        return Err(err("E_ASSET_FORMAT", "invalid WOFF2 signature"));
    }
    let flavor = u32_at(bytes, 4)?;
    if !matches!(flavor, 0x0001_0000 | 0x4f54_544f | 0x7472_7565) {
        return Err(err("E_ASSET_FORMAT", "unsupported WOFF2 SFNT flavor"));
    }
    if u32_at(bytes, 8)? != bytes.len() as u32 {
        return Err(corrupt("WOFF2 length differs from its container"));
    }
    let num_tables = u16_at(bytes, 12)?;
    if !(1..=64).contains(&num_tables) || u16_at(bytes, 14)? != 0 {
        return Err(corrupt("invalid WOFF2 table count or reserved field"));
    }
    let total_sfnt_size = u32_at(bytes, 16)?;
    let total_compressed_size = u32_at(bytes, 20)?;
    if total_sfnt_size == 0 || total_sfnt_size > WOFF2_MAX_SFNT_BYTES {
        return Err(err("E_ASSET_TOO_LARGE", "WOFF2 decoded SFNT byte bound"));
    }
    if total_compressed_size == 0 {
        return Err(corrupt("empty WOFF2 Brotli stream"));
    }
    let mut offset = WOFF2_HEADER_BYTES;
    let mut tags = BTreeSet::new();
    let mut expected_sfnt_size = 12u32
        .checked_add(16u32 * u32::from(num_tables))
        .ok_or_else(|| corrupt("WOFF2 SFNT size overflow"))?;
    let mut glyf_transformed = None;
    let mut loca_transformed = None;
    for _ in 0..num_tables {
        let flags = *bytes
            .get(offset)
            .ok_or_else(|| corrupt("truncated WOFF2 table directory"))?;
        offset += 1;
        let tag_index = flags & 0x3f;
        let tag = if tag_index == 63 {
            let tag: [u8; 4] = bytes
                .get(offset..offset + 4)
                .ok_or_else(|| corrupt("truncated WOFF2 table tag"))?
                .try_into()
                .map_err(corrupt)?;
            offset += 4;
            if tag.iter().any(|byte| !(0x20..=0x7e).contains(byte)) {
                return Err(corrupt("invalid WOFF2 arbitrary table tag"));
            }
            tag
        } else {
            known_tag(tag_index).ok_or_else(|| corrupt("invalid WOFF2 table tag"))?
        };
        if !tags.insert(tag) {
            return Err(corrupt("duplicate WOFF2 table"));
        }
        let original_length = base128(bytes, &mut offset)?;
        let transformation_version = flags >> 6;
        let is_glyf = tag == *b"glyf";
        let is_loca = tag == *b"loca";
        let is_hmtx = tag == *b"hmtx";
        let is_glyf_or_loca = is_glyf || is_loca;
        if is_glyf_or_loca {
            if !matches!(transformation_version, 0 | 3) {
                return Err(corrupt("invalid WOFF2 glyf/loca transformation"));
            }
        } else if is_hmtx {
            if !matches!(transformation_version, 0 | 1) {
                return Err(corrupt("invalid WOFF2 hmtx transformation"));
            }
        } else if transformation_version != 0 {
            return Err(corrupt("invalid WOFF2 table transformation"));
        }
        let has_transformed_length = if is_glyf_or_loca {
            transformation_version == 0
        } else {
            transformation_version != 0
        };
        if has_transformed_length {
            let transform_length = base128(bytes, &mut offset)?;
            if is_loca && transform_length != 0 {
                return Err(corrupt("invalid WOFF2 transformed loca length"));
            }
            if transform_length > WOFF2_MAX_SFNT_BYTES {
                return Err(err("E_ASSET_TOO_LARGE", "WOFF2 transformed table byte bound"));
            }
        }
        if is_glyf_or_loca {
            let transformed = transformation_version == 0;
            if is_glyf {
                glyf_transformed = Some(transformed);
            } else {
                loca_transformed = Some(transformed);
            }
        }
        expected_sfnt_size = expected_sfnt_size
            .checked_add(original_length.saturating_add(3) & !3)
            .ok_or_else(|| corrupt("WOFF2 SFNT size overflow"))?;
        if expected_sfnt_size > WOFF2_MAX_SFNT_BYTES {
            return Err(err("E_ASSET_TOO_LARGE", "WOFF2 decoded SFNT byte bound"));
        }
    }
    if glyf_transformed.is_some() != loca_transformed.is_some()
        || glyf_transformed.is_some() && glyf_transformed != loca_transformed
    {
        return Err(corrupt(
            "WOFF2 glyf/loca tables have inconsistent transforms",
        ));
    }
    if expected_sfnt_size != total_sfnt_size {
        return Err(corrupt("WOFF2 total SFNT size differs from its directory"));
    }
    let compressed_end = offset
        .checked_add(usize::try_from(total_compressed_size).map_err(corrupt)?)
        .filter(|end| *end <= bytes.len())
        .ok_or_else(|| corrupt("WOFF2 compressed data out of bounds"))?;
    let meta_offset = u32_at(bytes, 28)?;
    let meta_length = u32_at(bytes, 32)?;
    let meta_original_length = u32_at(bytes, 36)?;
    if meta_length == 0 && meta_original_length != 0
        || meta_length != 0 && meta_original_length == 0
    {
        return Err(corrupt("invalid WOFF2 metadata original length"));
    }
    if meta_original_length > WOFF2_MAX_META_BYTES {
        return Err(err("E_ASSET_TOO_LARGE", "WOFF2 metadata original byte bound"));
    }
    validate_auxiliary_region(
        bytes.len(),
        meta_offset,
        meta_length,
        compressed_end,
        "metadata",
    )?;
    let private_offset = u32_at(bytes, 40)?;
    let private_length = u32_at(bytes, 44)?;
    validate_auxiliary_region(
        bytes.len(),
        private_offset,
        private_length,
        compressed_end,
        "private",
    )?;
    if meta_length != 0 && private_length != 0 {
        let meta_start = meta_offset as usize;
        let meta_end = meta_start + meta_length as usize;
        let private_start = private_offset as usize;
        let private_end = private_start + private_length as usize;
        if meta_start < private_end && private_start < meta_end {
            return Err(corrupt("WOFF2 metadata and private data overlap"));
        }
    }
    Ok(FontFacts {
        num_tables,
        sfnt_bytes: total_sfnt_size,
        compressed_bytes: total_compressed_size,
        delivery_bytes: bytes.len() as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Vec<u8> {
        let mut bytes = vec![0u8; 52];
        bytes[..4].copy_from_slice(b"wOF2");
        bytes[4..8].copy_from_slice(&0x0001_0000u32.to_be_bytes());
        bytes[8..12].copy_from_slice(&52u32.to_be_bytes());
        bytes[12..14].copy_from_slice(&1u16.to_be_bytes());
        bytes[16..20].copy_from_slice(&44u32.to_be_bytes());
        bytes[20..24].copy_from_slice(&2u32.to_be_bytes());
        bytes[48] = 1;
        bytes[49] = 16;
        bytes[50] = 1;
        bytes
    }

    #[test]
    fn bounded_valid_header_and_directory() {
        let facts = validate_embedded_woff2(&fixture()).unwrap();
        assert_eq!(facts.num_tables, 1);
        assert_eq!(facts.sfnt_bytes, 44);
        assert_eq!(facts.compressed_bytes, 2);
        assert_eq!(facts.delivery_bytes, 52);
    }

    #[test]
    fn malformed_lengths_counts_and_bomb_sizes_are_rejected() {
        let valid = fixture();
        for bytes in [
            vec![],
            valid[..47].to_vec(),
            vec![0; WOFF2_DELIVERY_MAX_BYTES + 1],
        ] {
            assert!(validate_embedded_woff2(&bytes).is_err());
        }
        let mut bad = valid.clone();
        bad[8] = 1;
        assert!(validate_embedded_woff2(&bad).is_err());
        let mut bad = valid.clone();
        bad[13] = 65;
        assert!(validate_embedded_woff2(&bad).is_err());
        let mut bad = valid.clone();
        bad[16..20].copy_from_slice(&(WOFF2_MAX_SFNT_BYTES + 1).to_be_bytes());
        assert_eq!(
            validate_embedded_woff2(&bad).unwrap_err().code,
            "E_ASSET_TOO_LARGE"
        );
        let mut bad = valid;
        bad[20..24].copy_from_slice(&100u32.to_be_bytes());
        assert!(validate_embedded_woff2(&bad).is_err());
    }
}
