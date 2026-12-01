The @resvg/resvg-wasm package ships no license file, so its license (MPL-2.0, from
https://github.com/yisibl/resvg-js at tag v2.6.2) is kept here and added to
dist/THIRD_PARTY_NOTICES.md by scripts/build.mjs.

Its index_bg.wasm is resvg-js compiled from Rust. It includes resvg 0.34 and the crates
it depends on (usvg, tiny-skia, rustybuzz, fontdb, ttf-parser and others), which are
under MPL-2.0, MIT, Apache-2.0 and BSD licenses. Source code and license texts:

- https://github.com/yisibl/resvg-js/tree/v2.6.2
- https://github.com/RazrFalcon/resvg/tree/v0.34.0
