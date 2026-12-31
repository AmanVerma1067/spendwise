"""Only local OCR sees pixels, dates and amounts."""

import re
import subprocess
from datetime import date
from decimal import Decimal
from io import BytesIO
from typing import Literal

from fastapi import HTTPException
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field

from .analysis import Extraction
from .provider import Unavailable, generate
from .search import pdf_text


def read(data: bytes):
    if data.startswith(b"%PDF-"):
        return pdf_text(data)
    try:
        with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as image:
            if image.width * image.height > 12000000:
                raise ValueError()
            pixels = BytesIO()
            image.convert("RGB").save(pixels, format="PNG")
        return subprocess.run(
            ["tesseract", "stdin", "stdout", "-l", "eng"],
            input=pixels.getvalue(),
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=12,
        ).stdout.decode()
    except FileNotFoundError:
        raise HTTPException(503, "Local OCR engine unavailable") from None
    except (OSError, ValueError, subprocess.SubprocessError, Image.DecompressionBombError):
        raise HTTPException(422, "Unreadable synthetic PDF, PNG or JPEG") from None


class Pick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["receipt", "payslip"]
    line: int = Field(ge=0)
    confidence: float = Field(ge=0, le=1)


def extract(data: bytes):
    text = read(data)
    dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", text)
    choices = []
    for line in text.splitlines():
        match = re.search(
            r"(?i)\b(?:grand total|total|net pay|amount paid|net salary)\b\D{0,12}(\d{1,16}\.\d{2})\b",
            line,
        )
        if match and Decimal(match[1]) > 0:
            choices.append((line[:180], match[1]))
    try:
        when = date.fromisoformat(dates[0])
        if not 1 <= len(choices) <= 25:
            raise ValueError()
    except (ValueError, IndexError):
        raise HTTPException(
            422, "Expected ISO date and labelled total or net pay with two decimals"
        ) from None
    picked = generate(
        "Classify receipt or payslip. Select the grand total or net pay line by zero-based index.",
        [line for line, _ in choices],
        Pick,
    )
    if picked.line >= len(choices):
        raise Unavailable()
    return Extraction(
        kind=picked.kind,
        amount=choices[picked.line][1],
        date=when,
        description="Receipt" if picked.kind == "receipt" else "Payslip",
        confidence=picked.confidence,
        warnings=["Verify amount, currency, date and duplicate entries before saving."],
    )
