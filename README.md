# Credit Union Department (State of Texas) Website

Public website and Staff Portal for the **Credit Union Department** (State of Texas), built with Node.js and MySQL 8.0+.

## Hosting Modes

### 1. Netlify (Current Customer Progress Preview)
Netlify reads `netlify.toml` automatically:
- **Build command**: `node scripts/sync-preview.js`
- **Publish directory**: `customer-preview`

Every push to GitHub automatically rebuilds `customer-preview/` from `index.html`, `CUD_Admin_Portal.html`, and `data/content.json` and publishes the customer preview.

### 2. Hostinger (Permanent Live Node.js + MySQL App)
1. In Hostinger hPanel, create a **MySQL Database** and note the database name, username, and password.
2. Create a **Node.js Web App** connected to `https://github.com/ksolomon68/credituniondept`:
   - **Entry file**: `server.js` (`npm start`)
   - **Node version**: 20.x or 22.x+
3. Add Environment Variables in Hostinger (see `.env.example`):
   - `CUD_DB_BACKEND=mysql`
   - `CUD_DB_HOST=127.0.0.1` (or your Hostinger MySQL host)
   - `CUD_DB_PORT=3306`
   - `CUD_DB_NAME=<your_mysql_db_name>`
   - `CUD_DB_USER=<your_mysql_user>`
   - `CUD_DB_PASSWORD=<your_mysql_password>`
   - `CUD_ADMIN_USER=admin`
   - `CUD_ADMIN_PASSWORD=<strong_12+_char_password>`
   - `CUD_HTTPS=1`
4. On first start, `server.js` automatically runs `sql/schema.sql` to create all 18 MySQL tables and seeds initial site data from `data/content.json`. (You can also import `sql/schema.sql` and `sql/seed.sql` manually in phpMyAdmin if preferred.)

## Local Development

```bash
npm install
npm start
```

- Public website: `http://localhost:5517`
- Staff Portal: `http://localhost:5517/CUD_Admin_Portal.html`
