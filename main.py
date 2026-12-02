"""Vercel discovers this FastAPI entrypoint."""

import os

import psycopg

from dictionary_api import create_app
from postgres_dictionary import DictionaryUnavailable, PostgresDictionary


def load_dictionary():
    dsn = os.environ.get("ALAR_DATABASE_URL")
    if not dsn:
        raise DictionaryUnavailable("ALAR_DATABASE_URL is missing")
    return PostgresDictionary(dsn)


app = create_app(dictionary_factory=load_dictionary, database_errors=(psycopg.Error, DictionaryUnavailable))
