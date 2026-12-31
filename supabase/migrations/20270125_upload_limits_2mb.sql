-- Tope de 2 MB por archivo en todos los buckets (el cliente ya sube las fotos comprimidas,
-- ver src/utils/imageCompress.js → prepareUpload). `payment-proofs` conserva su tope de 1 MB.
-- `transaction-images` admite además PDF: el formulario de Finanzas siempre lo ofreció, pero el
-- bucket lo rechazaba. Los archivos ya guardados no se tocan. Idempotente.
UPDATE storage.buckets
   SET file_size_limit = 2097152
 WHERE id IN ('transaction-images', 'product-images', 'store-banners', 'company-logos');

UPDATE storage.buckets
   SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']
 WHERE id = 'transaction-images';
