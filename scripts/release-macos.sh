#!/usr/bin/env bash
set -euo pipefail

# Build, sign, and (optionally) notarize mule for macOS distribution.
# No signing identity or Apple credentials are stored in this script;
# supply them via CLI flags or environment variables.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="${ROOT_DIR}/apps/mule"
DEFAULT_ENTITLEMENTS="${ROOT_DIR}/scripts/entitlements.plist"

SIGN_IDENTITY="${MULE_SIGN_IDENTITY:-}"
NOTARY_PROFILE="${MULE_NOTARY_PROFILE:-}"
ENTITLEMENTS="${MULE_ENTITLEMENTS:-${DEFAULT_ENTITLEMENTS}}"
OUT_DIR="${ROOT_DIR}/dist"
ARCH=""
ADHOC=0
SKIP_NOTARIZE=0
BUILD_DMG=0
NSH_BIN="${NSH_BIN:-}"

usage() {
  cat <<'EOF'
Usage: scripts/release-macos.sh [options]

Options:
  --sign <IDENTITY>          Developer ID Application identity
                             (or set MULE_SIGN_IDENTITY)
  --adhoc                    Build with ad-hoc signature (`-`) and skip notarization
  --notary-profile <NAME>    Keychain profile created via `xcrun notarytool store-credentials`
                             (or set MULE_NOTARY_PROFILE)
  --skip-notarize            Sign with Developer ID but skip Apple notarization
  --arch <ARCH>              Target arch: arm64 | x86_64 | universal (default: host arch)
  --dmg                      Also package a signed (and notarized) .dmg installer
  --entitlements <PATH>      Entitlements plist for Hardened Runtime
                             (default: scripts/entitlements.plist)
  --out <DIR>                Output directory (default: dist)
  --nsh <PATH>               Path to `nsh` binary (or set NSH_BIN)
  -h, --help                 Show this help

Examples:
  # 1. Store notarization credentials once (in your macOS Keychain, never in git):
  xcrun notarytool store-credentials "mule-notary" \
    --apple-id "you@example.com" --team-id "YOUR_TEAM_ID" --password "xxxx-xxxx-xxxx-xxxx"

  # 2. Build, sign with Developer ID, notarize, staple, and output zip + dmg:
  scripts/release-macos.sh \
    --sign "Developer ID Application: Your Name (YOUR_TEAM_ID)" \
    --notary-profile "mule-notary" \
    --dmg

  # 3. Local ad-hoc test build:
  scripts/release-macos.sh --adhoc
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --sign)
      SIGN_IDENTITY="${2:-}"
      shift 2
      ;;
    --adhoc)
      ADHOC=1
      SKIP_NOTARIZE=1
      shift
      ;;
    --notary-profile)
      NOTARY_PROFILE="${2:-}"
      shift 2
      ;;
    --skip-notarize)
      SKIP_NOTARIZE=1
      shift
      ;;
    --arch)
      ARCH="${2:-}"
      shift 2
      ;;
    --dmg)
      BUILD_DMG=1
      shift
      ;;
    --entitlements)
      ENTITLEMENTS="${2:-}"
      shift 2
      ;;
    --out)
      OUT_DIR="${2:-}"
      shift 2
      ;;
    --nsh)
      NSH_BIN="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "Error: this script must be run on macOS." >&2
  exit 1
fi

if [[ -z "${ARCH}" ]]; then
  case "$(uname -m)" in
    arm64) ARCH="arm64" ;;
    x86_64) ARCH="x86_64" ;;
    *)
      echo "Error: unsupported host architecture: $(uname -m)" >&2
      exit 1
      ;;
  esac
fi

case "${ARCH}" in
  arm64|x86_64|universal) ;;
  *)
    echo "Error: --arch must be arm64, x86_64, or universal (got: ${ARCH})" >&2
    exit 1
    ;;
esac

if [[ -z "${NSH_BIN}" ]]; then
  if command -v nsh >/dev/null 2>&1; then
    NSH_BIN="$(command -v nsh)"
  elif [[ -x "${ROOT_DIR}/.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh" ]]; then
    NSH_BIN="${ROOT_DIR}/.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh/bin/nsh"
    export NSH_HOME="${NSH_HOME:-${ROOT_DIR}/.trellis/tasks/12-24-lvma-mtp-app/spike/work/nsh-home}"
  else
    echo "Error: 'nsh' not found in PATH. Install nsh or pass --nsh <path>." >&2
    exit 1
  fi
fi

if [[ "${ADHOC}" -eq 0 && -z "${SIGN_IDENTITY}" ]]; then
  echo "Error: --sign <IDENTITY> (or MULE_SIGN_IDENTITY) is required, or pass --adhoc." >&2
  echo "Available signing identities on this Mac:" >&2
  security find-identity -v -p codesigning >&2 || true
  exit 1
fi

if [[ "${ADHOC}" -eq 0 && ! -f "${ENTITLEMENTS}" ]]; then
  echo "Error: entitlements file not found: ${ENTITLEMENTS}" >&2
  exit 1
fi

if [[ "${ADHOC}" -eq 0 && "${SKIP_NOTARIZE}" -eq 0 && -z "${NOTARY_PROFILE}" ]]; then
  echo "Error: --notary-profile <NAME> (or MULE_NOTARY_PROFILE) is required for notarization." >&2
  echo "Pass --skip-notarize to sign without notarizing." >&2
  exit 1
fi

APP_VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "${APP_DIR}/nsh.json")"
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGE_DIR}"' EXIT

mkdir -p "${OUT_DIR}"
OUT_DIR="$(cd "${OUT_DIR}" && pwd)"

echo "==> Packaging mule v${APP_VERSION} (arch: ${ARCH}) with $("${NSH_BIN}" --version)"
if [[ "${ADHOC}" -eq 1 ]]; then
  (cd "${APP_DIR}" && "${NSH_BIN}" package --target macos --arch "${ARCH}" --sign -)
else
  (cd "${APP_DIR}" && "${NSH_BIN}" package --target macos --arch "${ARCH}" --sign "${SIGN_IDENTITY}")
fi

BUILT_APP="${APP_DIR}/.nsh/out/Mule.app"
if [[ ! -d "${BUILT_APP}" ]]; then
  echo "Error: expected app bundle not found at ${BUILT_APP}" >&2
  exit 1
fi

STAGED_APP="${STAGE_DIR}/Mule.app"
cp -R "${BUILT_APP}" "${STAGED_APP}"

if [[ "${ADHOC}" -eq 0 ]]; then
  echo "==> Signing Mule.app with Hardened Runtime + timestamp"
  codesign \
    --force \
    --deep \
    --options runtime \
    --timestamp \
    --entitlements "${ENTITLEMENTS}" \
    --sign "${SIGN_IDENTITY}" \
    "${STAGED_APP}"

  echo "==> Verifying code signature"
  codesign --verify --deep --strict --verbose=2 "${STAGED_APP}"

  if [[ "${SKIP_NOTARIZE}" -eq 0 ]]; then
    SUBMIT_ZIP="${STAGE_DIR}/mule-notary-submit.zip"
    echo "==> Creating notarization archive"
    ditto -c -k --keepParent "${STAGED_APP}" "${SUBMIT_ZIP}"

    echo "==> Submitting to Apple notary service (profile: ${NOTARY_PROFILE})"
    xcrun notarytool submit "${SUBMIT_ZIP}" \
      --keychain-profile "${NOTARY_PROFILE}" \
      --wait

    echo "==> Stapling notarization ticket to Mule.app"
    xcrun stapler staple "${STAGED_APP}"
    xcrun stapler validate "${STAGED_APP}"

    echo "==> Verifying Gatekeeper assessment"
    spctl -a -vvv -t exec "${STAGED_APP}"
  else
    echo "==> Skipping notarization (--skip-notarize)"
  fi
else
  echo "==> Verifying ad-hoc signature"
  codesign --verify --deep --strict "${STAGED_APP}"
fi

SUFFIX="macos-${ARCH}"
if [[ "${ADHOC}" -eq 1 ]]; then
  SUFFIX="${SUFFIX}-adhoc"
elif [[ "${SKIP_NOTARIZE}" -eq 1 ]]; then
  SUFFIX="${SUFFIX}-signed"
fi

ZIP_NAME="mule-${APP_VERSION}-${SUFFIX}.zip"
ZIP_PATH="${OUT_DIR}/${ZIP_NAME}"
rm -f "${ZIP_PATH}" "${ZIP_PATH}.sha256"

echo "==> Writing release archive: ${ZIP_PATH}"
ditto -c -k --keepParent "${STAGED_APP}" "${ZIP_PATH}"
(cd "${OUT_DIR}" && shasum -a 256 "${ZIP_NAME}" | tee "${ZIP_NAME}.sha256")

if [[ "${BUILD_DMG}" -eq 1 ]]; then
  DMG_STAGE="${STAGE_DIR}/dmg-root"
  mkdir -p "${DMG_STAGE}"
  cp -R "${STAGED_APP}" "${DMG_STAGE}/Mule.app"
  ln -s /Applications "${DMG_STAGE}/Applications"

  DMG_NAME="mule-${APP_VERSION}-${SUFFIX}.dmg"
  DMG_PATH="${OUT_DIR}/${DMG_NAME}"
  rm -f "${DMG_PATH}" "${DMG_PATH}.sha256"

  echo "==> Creating DMG: ${DMG_PATH}"
  hdiutil create \
    -volname "mule ${APP_VERSION}" \
    -srcfolder "${DMG_STAGE}" \
    -ov \
    -format UDZO \
    "${DMG_PATH}"

  if [[ "${ADHOC}" -eq 0 ]]; then
    echo "==> Signing DMG"
    codesign --force --timestamp --sign "${SIGN_IDENTITY}" "${DMG_PATH}"

    if [[ "${SKIP_NOTARIZE}" -eq 0 ]]; then
      echo "==> Notarizing and stapling DMG"
      xcrun notarytool submit "${DMG_PATH}" \
        --keychain-profile "${NOTARY_PROFILE}" \
        --wait
      xcrun stapler staple "${DMG_PATH}"
      xcrun stapler validate "${DMG_PATH}"
    fi
  fi

  (cd "${OUT_DIR}" && shasum -a 256 "${DMG_NAME}" | tee "${DMG_NAME}.sha256")
fi

echo "==> Done. Artifacts in ${OUT_DIR}:"
ls -lh "${OUT_DIR}"/mule-"${APP_VERSION}"-"${SUFFIX}"*
