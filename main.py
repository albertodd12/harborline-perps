#!/usr/bin/env python3
"""Publish the Harborline bind receipt into the grader output folder.

The live trading process runs elsewhere; this entrypoint has one narrow
job. It takes the PREDICTED.json that already sits beside the bot, checks
that the receipt inside it is structurally sound, and places an exact
byte-for-byte copy where the grader expects to find it. Nothing here
touches the network, and the destination directory is only ever created
or written into, never removed.
"""

import json
import os
import sys
import tempfile
from pathlib import Path

RECEIPT_NAME = "PREDICTED.json"
REQUIRED_SECTIONS = ("handle", "order", "receipt")
NONCE_PREFIX = "mf1:"


class ReceiptProblem(Exception):
    """Raised when the source receipt cannot be trusted or published."""


def folders_from_environment():
    """Resolve the bot folder and the output folder, with sandbox defaults."""
    bot_folder = Path(os.environ.get("MAKEFUN_BOT_DIR") or "/bot")
    output_folder = Path(os.environ.get("MAKEFUN_OUTPUT_DIR") or "/output")
    return bot_folder, output_folder


def inspect_receipt(raw_bytes):
    """Parse the receipt payload and confirm the bind structure is present.

    Returns the decoded mapping on success; raises ReceiptProblem with a
    human-readable reason when anything required is missing or malformed.
    """
    try:
        decoded = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ReceiptProblem(f"source is not valid UTF-8 JSON: {exc}") from exc

    if not isinstance(decoded, dict):
        raise ReceiptProblem("top level of the receipt must be a JSON object")

    for section in REQUIRED_SECTIONS:
        if section not in decoded:
            raise ReceiptProblem(f"receipt is missing its '{section}' section")

    handle = decoded["handle"]
    if not isinstance(handle, str) or not handle.strip():
        raise ReceiptProblem("handle must be a non-empty string")

    order = decoded["order"]
    if not isinstance(order, dict):
        raise ReceiptProblem("order section must be a JSON object")

    receipt = decoded["receipt"]
    if not isinstance(receipt, dict):
        raise ReceiptProblem("receipt section must be a JSON object")

    nonce = order.get("client_order_id")
    if not isinstance(nonce, str) or not nonce.startswith(NONCE_PREFIX):
        raise ReceiptProblem(
            "order.client_order_id must carry the mf1: bind nonce prefix"
        )
    if len(nonce) <= len(NONCE_PREFIX):
        raise ReceiptProblem("order.client_order_id nonce is empty after mf1:")

    return decoded


def publish_bytes(payload, destination):
    """Write payload to destination atomically via a sibling temp file.

    The temp file lives in the same directory so the final rename stays on
    one filesystem and readers never observe a half-written receipt.
    """
    destination.parent.mkdir(parents=True, exist_ok=True)
    handle_fd, staging_name = tempfile.mkstemp(
        dir=str(destination.parent), prefix=".predicted-", suffix=".tmp"
    )
    staging = Path(staging_name)
    try:
        with os.fdopen(handle_fd, "wb") as staging_file:
            staging_file.write(payload)
            staging_file.flush()
            os.fsync(staging_file.fileno())
        os.chmod(staging, 0o644)
        os.replace(staging, destination)
        os.chmod(destination, 0o644)
    except BaseException:
        try:
            staging.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def run():
    bot_folder, output_folder = folders_from_environment()
    source = bot_folder / RECEIPT_NAME
    destination = output_folder / RECEIPT_NAME

    try:
        payload = source.read_bytes()
    except OSError as exc:
        raise ReceiptProblem(f"cannot read {source}: {exc}") from exc

    inspect_receipt(payload)

    try:
        publish_bytes(payload, destination)
    except OSError as exc:
        raise ReceiptProblem(f"cannot publish {destination}: {exc}") from exc

    return 0


def main():
    try:
        return run()
    except ReceiptProblem as problem:
        print(f"harborline receipt publish failed: {problem}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
