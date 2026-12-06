-- 0070_kitchen_burn_down.sql — a reorder level per food item and the burn-down
-- settings, so the kitchen can see how many days of stock are left instead of a
-- bare low-stock flag.
--
-- The runway is computed from what the store actually issued (store_requisition
-- items on reconciled slips), not from what the menu says should be used: the
-- issue slip is the record the cook and the storekeeper both signed.
--
-- No new tables: inventory_items already carries code/name/unit, and
-- daily_store_requisitions + store_requisition_items already carry the issues.

ALTER TABLE public.inventory_items
    ADD COLUMN IF NOT EXISTS reorder_level numeric(12,3) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.inventory_items.reorder_level IS
    'Quantity in the item unit at or below which the item must be reordered (0 = not set).';

-- One sensible default per school. It is a tenant_settings row (the table the
-- variance thresholds already use), so a school can retune it without a deploy.
INSERT INTO public.tenant_settings (tenant_id, key, value)
SELECT DISTINCT t.tenant_id, 'kitchen_burn_down',
       '{"window_days": 14, "alert_days": 7}'::jsonb
  FROM public.schools t
 WHERE NOT EXISTS (
        SELECT 1 FROM public.tenant_settings s
         WHERE s.tenant_id = t.tenant_id AND s.key = 'kitchen_burn_down'
       );

-- The burn-down joins issues by item over a date window; the requisition date
-- lives on the parent slip, so both sides get an index for that path.
CREATE INDEX IF NOT EXISTS idx_inventory_items_tenant_active
    ON public.inventory_items (tenant_id, is_active);

CREATE INDEX IF NOT EXISTS idx_store_requisition_items_item
    ON public.store_requisition_items (tenant_id, inventory_item_id);
