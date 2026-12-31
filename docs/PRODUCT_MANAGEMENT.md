# Gestión de Productos e Imágenes

Módulo de productos inspirado en WooCommerce: categorización, SKU, precio regular, precio de oferta y carga de imágenes desde el equipo o desde la nube.

## Campos del producto

| Campo | Descripción |
| --- | --- |
| `name` | Nombre del producto (obligatorio). |
| `sku` | SKU único (validación insensible a mayúsculas/minúsculas). |
| `category` | Categoría (`ProductCategory`), administrable en el panel. |
| `price` | **Precio regular** (obligatorio, ≥ 0). |
| `salePrice` | **Precio de oferta** opcional; si es > 0 debe ser menor al precio regular. |
| `image` | URL de imagen local (`/public/products/images/...`) o externa `http(s)`. |
| `costPrice`, `stockQuantity`, `minStock`, `unit`, `taxRate`, `trackStock`, `allowBackorder`, `enabled` | Stock, costos e impuestos. |

El backend expone además los campos calculados `effectivePrice` y `onSale`: si existe precio de oferta válido, el precio efectivo es el de oferta. Ese precio efectivo se usa automáticamente en POS, facturas, cotizaciones y órdenes de venta cuando no se envía un precio explícito.

## Migración

`backend/prisma/migrations/0002_product_sale_price/migration.sql` agrega la columna `salePrice` a `Product`. Se aplica automáticamente en cada arranque del backend con `prisma migrate deploy`.

## API de imágenes de producto

Ambos endpoints requieren JWT de administrador (rutas montadas bajo `/api` con `requireDatabase` + `isValidAuthToken`) y están protegidos con rate limit (60 operaciones / 15 minutos por IP).

### 1. Subida local

```http
POST /api/product/upload-image
Authorization: Bearer <token>
Content-Type: multipart/form-data

file=<archivo JPG/PNG/WebP>
```

Respuesta:

```json
{
  "success": true,
  "result": {
    "url": "https://api.tudominio.com/public/products/images/<uuid>.jpg",
    "path": "/public/products/images/<uuid>.jpg",
    "relativePath": "products/images/<uuid>.jpg"
  }
}
```

### 2. Importación desde URL (nube)

```http
POST /api/product/import-image
Authorization: Bearer <token>
Content-Type: application/json

{ "url": "https://ejemplo.com/producto.jpg" }
```

### Medidas de seguridad aplicadas

- Autenticación JWT obligatoria y rate limiting por IP.
- Tamaño máximo 5MB; un único archivo; campo `file` únicamente; límite de campos/partes multipart.
- Tipos permitidos: JPEG, PNG y WebP (se rechazan SVG/GIF y otros).
- Validación por **firma binaria** (magic bytes), no solo por `Content-Type` declarado.
- Nombre aleatorio con `crypto.randomUUID()`; nunca se usa el nombre original ni rutas del usuario.
- Escritura exclusiva dentro de `UPLOAD_DIR/public/products/images` con volumen persistente.
- Servido con `X-Content-Type-Options: nosniff` y validación de rutas del router público (`isPathInside`).
- Importación remota con protección **anti-SSRF**: solo `http/https`, puertos 80/443, sin credenciales en URL, resolución DNS validada contra rangos privados/reservados (IPv4/IPv6), validación en el `lookup` de la conexión, máximo 3 redirecciones, timeout de 10s y límite de 5MB descargados.
- Errores de validación devuelven `4xx` con mensaje claro; no se exponen trazas.

## Seed demo

`backend/scripts/seed-demo.mjs` (o `npm run seed:demo` en `backend/`) crea de forma idempotente:

- 8 categorías tecnológicas (Cámaras, Audio, Teclados, Mouses, Monitores, Almacenamiento, Streaming, Accesorios).
- 30 productos con SKU, precios regulares, precios de oferta, costos, stock e imágenes.
- 12 clientes de ejemplo.

Las imágenes se buscan en Wikimedia Commons (licencias libres) y se suben al backend mediante `POST /api/product/upload-image`; incluye fallback a URL externa si el endpoint no está disponible.

Variables requeridas: `ADMIN_EMAIL`, `ADMIN_PASSWORD`; opcional `API_BASE_URL` (por defecto el despliegue de Easypanel).

```bash
cd backend
ADMIN_EMAIL=admin@tu-dominio.local ADMIN_PASSWORD=tu-clave npm run seed:demo
npm run seed:demo -- --refresh-images
```
