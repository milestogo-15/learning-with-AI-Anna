"""Expose the local Alar dictionary over FastAPI."""

from contextlib import asynccontextmanager, closing
from functools import cache
import logging
from pathlib import Path
import sqlite3
from time import perf_counter_ns
from typing import Annotated, Literal
import unicodedata
from uuid import uuid4

from fastapi import FastAPI, Path as PathParameter, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from starlette.exceptions import HTTPException

from alar_retrieval import Dictionary
from build_search_index import CORPUS_PATH, INDEX_PATH


LOGGER = logging.getLogger("uvicorn.error")
Language = Literal["auto", "en", "kn", "roman"]
SearchMode = Literal["auto", "exact", "normalized", "fuzzy"]
SearchText = Annotated[str, StringConstraints(min_length=1, max_length=100)]
ResultLimit = Annotated[int, Field(ge=1, le=25)]


class Lookup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: SearchText = Field(description="English gloss, Kannada headword, or Roman spelling")
    language: Language = Field(default="auto", description="Auto uses Kannada when the input has Kannada characters and English otherwise")
    limit: ResultLimit = 10
    pos: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] | None = None

    @field_validator("query")
    @classmethod
    def meaningful_query(cls, value):
        if not any(char.isalnum() for char in value):
            raise ValueError("Query must include a letter or digit")
        if any(unicodedata.category(char) in {"Cc", "Cs"} for char in value):
            raise ValueError("Query contains an unsupported control character")
        return value

    @field_validator("pos")
    @classmethod
    def normalize_pos(cls, value):
        return value.lower() if value is not None else None


class SearchInput(Lookup):
    mode: SearchMode = Field(default="auto", description="Exact uses source headwords, source phones, or extracted English terms")


class BatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    queries: Annotated[list[SearchInput], Field(min_length=1, max_length=20)]


class Source(BaseModel):
    name: str
    author: str
    copyright_notice: str
    repository: str
    commit_sha: str
    yaml_sha256: str
    license: str
    license_uri: str


class Definition(BaseModel):
    definition_id: int
    ordinal: int
    text: str
    part_of_speech: str


class Entry(BaseModel):
    entry_id: int
    headword: str
    alar_phone: str
    roman_kannada: str | None
    transliteration_method: str | None
    transliteration_status: Literal["generated_unreviewed", "validated", "unavailable"]
    match_type: str
    matched_form: str | None
    matched_definition_ordinal: int | None
    definitions: list[Definition]
    source: Source


class SearchResult(BaseModel):
    query: str
    language: Literal["en", "kn", "roman"]
    mode: Literal["auto", "exact", "normalized", "fuzzy", "prefix"]
    results: list[Entry]
    elapsed_ms: float


class BatchResult(BaseModel):
    results: list[SearchResult]


class Stats(BaseModel):
    entries: int
    definition_occurrences: int
    indexed_english_senses: int
    generated_roman_displays: int
    validated_roman_displays: int
    english_lookup_aliases: int
    search_index_version: int
    source: Source


class ValidationDetail(BaseModel):
    location: list[str | int]
    message: str


class ErrorDetail(BaseModel):
    code: str
    message: str
    request_id: str
    details: list[ValidationDetail] | None = None


class ErrorResponse(BaseModel):
    error: ErrorDetail


def error(request, status, code, message, details=None):
    body = {"code": code, "message": message, "request_id": request.state.request_id}
    if details is not None:
        body["details"] = details
    return JSONResponse({"error": body}, status_code=status)


def create_app(corpus: Path = CORPUS_PATH, index: Path = INDEX_PATH, *, dictionary_factory=None,
               database_errors=(sqlite3.Error,)):
    @cache
    def current_dictionary():
        return dictionary_factory() if dictionary_factory is not None else Dictionary(corpus, index)

    @asynccontextmanager
    async def lifespan(application):
        if dictionary_factory is None:
            current_dictionary()
        yield

    application = FastAPI(title="Alar Dictionary Retrieval", version="1.0.0", lifespan=lifespan,
                          description="Local lexical retrieval over V. Krishna's Alar Kannada–English dictionary (ODbL 1.0).",
                          responses={422: {"model": ErrorResponse, "description": "Invalid request"},
                                     503: {"model": ErrorResponse, "description": "Dictionary unavailable"}})

    @application.middleware("http")
    async def trace(request, call_next):
        start = perf_counter_ns()
        request.state.request_id = uuid4().hex
        try:
            response = await call_next(request)
        except Exception:
            LOGGER.exception("Unhandled dictionary error request_id=%s", request.state.request_id)
            response = error(request, 500, "internal_error", "An unexpected error occurred")
        elapsed = (perf_counter_ns() - start) / 1_000_000
        response.headers["X-Request-ID"] = request.state.request_id
        response.headers["Server-Timing"] = f"app;dur={elapsed:.3f}"
        route = request.scope.get("route")
        LOGGER.info("request_id=%s method=%s route=%s status=%d latency_ms=%.3f", request.state.request_id,
                    request.method, getattr(route, "path", "unmatched"), response.status_code, elapsed)
        return response

    @application.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        details = [{"location": item["loc"], "message": item["msg"]} for item in exc.errors()]
        return error(request, 422, "invalid_request", "Request validation failed", details)

    @application.exception_handler(HTTPException)
    async def http_error(request, exc):
        codes = {404: "not_found", 405: "method_not_allowed"}
        response = error(request, exc.status_code, codes.get(exc.status_code, "http_error"), str(exc.detail))
        if exc.headers:
            response.headers.update(exc.headers)
        return response

    async def database_error(request, exc):
        LOGGER.error("Dictionary storage error request_id=%s (%s)", request.state.request_id, type(exc).__name__)
        return error(request, 503, "dictionary_unavailable", "Dictionary database is unavailable")

    for database_error_type in database_errors:
        application.add_exception_handler(database_error_type, database_error)

    @application.get("/health", tags=["service"])
    def health(request: Request):
        with closing(current_dictionary().connect()) as db:
            db.execute("SELECT singleton FROM corpus.source").fetchone()
        return {"status": "ok"}

    @application.get("/api/v1/dictionary/search", response_model=SearchResult, tags=["dictionary"])
    def search(request: Request, params: Annotated[SearchInput, Query()]):
        return current_dictionary().search(**params.model_dump())

    @application.get("/api/v1/dictionary/words/{id}", response_model=Entry, tags=["dictionary"],
                     responses={404: {"model": ErrorResponse, "description": "Entry ID not found"}})
    def word(request: Request, id: Annotated[int, PathParameter(ge=1, le=2**63 - 1)]):
        result = current_dictionary().word(id)
        if result is None:
            raise HTTPException(404, "Alar entry ID was not found")
        return result

    @application.get("/api/v1/dictionary/suggest", response_model=SearchResult, tags=["dictionary"])
    def suggest(request: Request, params: Annotated[Lookup, Query()]):
        return current_dictionary().suggest(**params.model_dump())

    @application.post("/api/v1/dictionary/batch-lookup", response_model=BatchResult, tags=["dictionary"])
    def batch(request: Request, body: BatchInput):
        dictionary = current_dictionary()
        return {"results": [dictionary.search(**params.model_dump()) for params in body.queries]}

    @application.get("/api/v1/dictionary/stats", response_model=Stats, tags=["dictionary"])
    def stats(request: Request):
        return current_dictionary().stats

    return application


app = create_app()
