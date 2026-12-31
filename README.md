# SIA01 Laboratory 2: University admin authentication

Ralph Lacanlale

PHP admin portal with signup, login, logout and one-time password reset. The code follows Appendix A of the lab guide. Synthetic data only.

## Run it

Needs PHP 8.1+ with `pdo_mysql` and `pdo_sqlite`, and MySQL 8.

```
mysql -u root -p -e "CREATE DATABASE sia01_admin CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
php -S 127.0.0.1:8080
```

Open http://127.0.0.1:8080/. The first request creates the tables from `schema.sql`. Defaults are host 127.0.0.1, user root and an empty password. Change them with `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` and `DB_PASS`.

No MySQL installed? Use Docker:

```
docker run -d --name sia01-mysql -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -p 127.0.0.1:3306:3306 mysql:8.4
docker exec sia01-mysql mysql -uroot -e "CREATE DATABASE sia01_admin CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
```

## Tests

`php tests/run.php` runs the 16 unit tests on in-memory SQLite.

`tests/browser_matrix.mjs` runs the Part C cases in Chrome and checks the MySQL rows. It needs Node, `npm i playwright-core`, the Docker container above, and an empty database. Set `BASE` if the app is on another port.

## Folders

- `diagrams/` has the design views (PNG) and the editable draw.io file
- `evidence/` has the test output and screenshots
