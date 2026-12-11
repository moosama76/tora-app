use crate::{MAX_FILE, MAX_PIXELS, MAX_SIDE, Result, err};
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, RgbaImage};
use std::io::Cursor;

fn corrupt(detail: impl ToString) -> crate::AssetError {
    err("E_ASSET_CORRUPT", detail)
}

fn dimension_bounds(width: u32, height: u32, max_side: u32, max_pixels: u64) -> Result<(u32, u32)> {
    if width == 0 || height == 0 || width > max_side || height > max_side {
        return Err(err("E_ASSET_TOO_LARGE", "WebP dimensions"));
    }
    if u64::from(width) * u64::from(height) > max_pixels {
        return Err(err("E_ASSET_TOO_LARGE", "WebP decoded pixel bound"));
    }
    Ok((width, height))
}

fn vp8_dimensions(data: &[u8]) -> Result<(u32, u32)> {
    if data.len() < 10 || data[3..6] != [0x9d, 0x01, 0x2a] {
        return Err(corrupt("invalid VP8 frame header"));
    }
    let width = u16::from_le_bytes([data[6], data[7]]) & 0x3fff;
    let height = u16::from_le_bytes([data[8], data[9]]) & 0x3fff;
    Ok((u32::from(width), u32::from(height)))
}

fn vp8l_dimensions(data: &[u8]) -> Result<(u32, u32)> {
    if data.len() < 5 || data[0] != 0x2f || data[4] >> 5 != 0 {
        return Err(corrupt("invalid VP8L frame header"));
    }
    let width = 1 + u32::from(data[1]) + (u32::from(data[2] & 0x3f) << 8);
    let height = 1
        + (u32::from(data[2]) >> 6)
        + (u32::from(data[3]) << 2)
        + (u32::from(data[4] & 0x0f) << 10);
    Ok((width, height))
}

pub(crate) fn validate_webp_container(
    bytes: &[u8],
    reject_color_profile: bool,
    max_side: u32,
    max_pixels: u64,
) -> Result<(u32, u32)> {
    if bytes.len() < 26 {
        return Err(corrupt("truncated WebP header"));
    }
    if bytes.len() as u64 > MAX_FILE {
        return Err(err("E_ASSET_TOO_LARGE", "WebP encoded byte bound"));
    }
    if &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return Err(err("E_ASSET_FORMAT", "invalid WebP RIFF header"));
    }
    let riff_size = u32::from_le_bytes(bytes[4..8].try_into().map_err(corrupt)?);
    if riff_size < 4 || u64::from(riff_size) + 8 != bytes.len() as u64 {
        return Err(corrupt("WebP RIFF size mismatch"));
    }
    let mut offset = 12usize;
    let mut image_dimensions = None;
    let mut extended_dimensions = None;
    while offset < bytes.len() {
        let header = bytes
            .get(offset..offset + 8)
            .ok_or_else(|| corrupt("truncated WebP chunk header"))?;
        let kind = &header[..4];
        let size = u32::from_le_bytes(header[4..8].try_into().map_err(corrupt)?) as usize;
        let start = offset + 8;
        let end = start
            .checked_add(size)
            .filter(|end| *end <= bytes.len())
            .ok_or_else(|| corrupt("truncated WebP chunk"))?;
        let padded_end = end
            .checked_add(size & 1)
            .filter(|end| *end <= bytes.len())
            .ok_or_else(|| corrupt("missing WebP chunk padding"))?;
        if size & 1 != 0 && bytes[end] != 0 {
            return Err(corrupt("nonzero WebP chunk padding"));
        }
        let data = &bytes[start..end];
        match kind {
            b"ANIM" | b"ANMF" => {
                return Err(err("E_ASSET_FORMAT", "animated WebP unsupported"));
            }
            b"ICCP" if reject_color_profile => {
                return Err(err(
                    "E_ASSET_COLOR_PROFILE",
                    "WebP ICC sources require reviewed conversion to sRGB before import",
                ));
            }
            b"VP8X" => {
                if extended_dimensions.is_some() || offset != 12 || data.len() != 10 {
                    return Err(corrupt("invalid or duplicate WebP VP8X chunk"));
                }
                let flags = data[0];
                if flags & 0x02 != 0 {
                    return Err(err("E_ASSET_FORMAT", "animated WebP unsupported"));
                }
                if flags & 0x20 != 0 && reject_color_profile {
                    return Err(err(
                        "E_ASSET_COLOR_PROFILE",
                        "WebP ICC sources require reviewed conversion to sRGB before import",
                    ));
                }
                if flags & 0xc1 != 0 || data[1..4] != [0; 3] {
                    return Err(corrupt("invalid WebP VP8X flags"));
                }
                let width =
                    1 + u32::from(data[4]) + (u32::from(data[5]) << 8) + (u32::from(data[6]) << 16);
                let height =
                    1 + u32::from(data[7]) + (u32::from(data[8]) << 8) + (u32::from(data[9]) << 16);
                extended_dimensions = Some((width, height));
            }
            b"VP8 " | b"VP8L" => {
                if image_dimensions.is_some() {
                    return Err(corrupt("multiple WebP image bitstreams"));
                }
                image_dimensions = Some(if kind == b"VP8 " {
                    vp8_dimensions(data)?
                } else {
                    vp8l_dimensions(data)?
                });
            }
            _ => {}
        }
        offset = padded_end;
    }
    let image_dimensions =
        image_dimensions.ok_or_else(|| corrupt("missing WebP image bitstream"))?;
    if extended_dimensions.is_some_and(|dimensions| dimensions != image_dimensions) {
        return Err(corrupt("WebP canvas and bitstream dimensions differ"));
    }
    dimension_bounds(image_dimensions.0, image_dimensions.1, max_side, max_pixels)
}

pub fn decode_embedded_webp(bytes: &[u8]) -> Result<RgbaImage> {
    let (width, height) = validate_webp_container(bytes, true, MAX_SIDE, MAX_PIXELS)?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::WebP);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(32 * 1024 * 1024);
    reader.limits(limits);
    let decode_error = |error: image::ImageError| {
        let code = if matches!(&error, image::ImageError::Limits(_)) {
            "E_ASSET_TOO_LARGE"
        } else {
            "E_ASSET_CORRUPT"
        };
        err(code, error)
    };
    let mut decoder = reader.into_decoder().map_err(decode_error)?;
    if decoder.dimensions() != (width, height) {
        return Err(corrupt("WebP decoder dimensions differ from its container"));
    }
    if decoder.icc_profile().map_err(decode_error)?.is_some() {
        return Err(err("E_ASSET_COLOR_PROFILE", "embedded WebP ICC profile"));
    }
    Ok(DynamicImage::from_decoder(decoder)
        .map_err(decode_error)?
        .into_rgba8())
}

pub fn validate_embedded_webp(bytes: &[u8]) -> Result<(u32, u32)> {
    Ok(decode_embedded_webp(bytes)?.dimensions())
}

pub fn encode_lossless_webp(pixels: &RgbaImage) -> Result<Vec<u8>> {
    if pixels.width() == 0
        || pixels.height() == 0
        || pixels.width() > MAX_SIDE
        || pixels.height() > MAX_SIDE
        || u64::from(pixels.width()) * u64::from(pixels.height()) > MAX_PIXELS
    {
        return Err(err("E_ASSET_TOO_LARGE", "WebP dimensions"));
    }
    let mut data = Vec::new();
    image::codecs::webp::WebPEncoder::new_lossless(&mut data)
        .write_image(
            pixels.as_raw(),
            pixels.width(),
            pixels.height(),
            image::ExtendedColorType::Rgba8,
        )
        .map_err(|error| err("E_ASSET_ENCODE", error))?;
    if decode_embedded_webp(&data)?.dimensions() != pixels.dimensions() {
        return Err(corrupt("encoded WebP dimensions changed unexpectedly"));
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixels() -> RgbaImage {
        RgbaImage::from_fn(32, 24, |x, y| {
            image::Rgba([
                (x * 7) as u8,
                (y * 11) as u8,
                (x + y) as u8,
                if (x + y) % 5 == 0 { 64 } else { 255 },
            ])
        })
    }

    fn with_chunk(bytes: &[u8], kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut output = bytes[..12].to_vec();
        output.extend_from_slice(kind);
        output.extend_from_slice(&(data.len() as u32).to_le_bytes());
        output.extend_from_slice(data);
        if data.len() & 1 != 0 {
            output.push(0);
        }
        output.extend_from_slice(&bytes[12..]);
        let size = (output.len() - 8) as u32;
        output[4..8].copy_from_slice(&size.to_le_bytes());
        output
    }

    #[test]
    fn lossless_encoding_is_deterministic_and_roundtrips_rgba() {
        let pixels = pixels();
        let first = encode_lossless_webp(&pixels).unwrap();
        let second = encode_lossless_webp(&pixels).unwrap();
        assert_eq!(first, second);
        assert!(first.windows(4).any(|window| window == b"VP8L"));
        assert_eq!(validate_embedded_webp(&first).unwrap(), (32, 24));
        assert_eq!(decode_embedded_webp(&first).unwrap(), pixels);
    }

    #[test]
    fn animation_profiles_and_riff_corruption_are_rejected() {
        let encoded = encode_lossless_webp(&pixels()).unwrap();
        let mut animated = with_chunk(&encoded, b"VP8X", &[0; 10]);
        animated[20] = 0x02;
        assert_eq!(
            validate_embedded_webp(&animated).unwrap_err().code,
            "E_ASSET_FORMAT"
        );
        let anim = with_chunk(&encoded, b"ANIM", &[0; 6]);
        assert_eq!(
            validate_embedded_webp(&anim).unwrap_err().code,
            "E_ASSET_FORMAT"
        );
        let icc = with_chunk(&encoded, b"ICCP", &[0; 16]);
        assert_eq!(
            validate_embedded_webp(&icc).unwrap_err().code,
            "E_ASSET_COLOR_PROFILE"
        );
        let mut bad_size = encoded.clone();
        bad_size[4..8].copy_from_slice(&0u32.to_le_bytes());
        assert!(validate_embedded_webp(&bad_size).is_err());
        assert!(validate_embedded_webp(&encoded[..encoded.len() - 1]).is_err());
    }

    #[test]
    fn delivery_dimension_limit_is_enforced_before_decode() {
        let pixels = RgbaImage::new(MAX_SIDE + 1, 1);
        let mut encoded = Vec::new();
        image::codecs::webp::WebPEncoder::new_lossless(&mut encoded)
            .write_image(
                pixels.as_raw(),
                pixels.width(),
                pixels.height(),
                image::ExtendedColorType::Rgba8,
            )
            .unwrap();
        assert_eq!(
            validate_embedded_webp(&encoded).unwrap_err().code,
            "E_ASSET_TOO_LARGE"
        );
    }
}
