-- Runs once, when the local PostgreSQL volume is first created.
-- Integration tests use this database and empty it freely; the tornaki database keeps local data.
CREATE DATABASE tornaki_test;
