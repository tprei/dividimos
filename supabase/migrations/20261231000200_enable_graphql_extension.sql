-- Production enables pg_graphql; the Postgres 17 image ships it uninstalled.

CREATE EXTENSION IF NOT EXISTS pg_graphql WITH SCHEMA graphql;
