import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "@shared/schema";

const tidbUrl = process.env.TIDB_DATABASE_URL;

if (!tidbUrl) {
  throw new Error(
    "[db] CRITICAL: TIDB_DATABASE_URL is not set. " +
    "The app will NOT fall back to any other database to prevent accidental data loss. " +
    "Set TIDB_DATABASE_URL in Replit Secrets (shared environment) and restart.",
  );
}

export let pool: mysql.Pool = null as any;
export let db: ReturnType<typeof drizzle<typeof schema>> = null as any;

async function initPool(): Promise<void> {
  pool = mysql.createPool({
    uri: tidbUrl!,
    ssl: { rejectUnauthorized: true },
    waitForConnections: true,
    connectionLimit: 10,
    dateStrings: true,
  });

  const conn = await pool.getConnection();
  conn.release();
  const host = tidbUrl!.split("@")[1]?.split("/")[0] ?? "unknown";
  console.log(`[db] Connected to TiDB Cloud (${host})`);
  db = drizzle(pool as any, { schema, mode: "default" });

  const migrations = [
    `CREATE TABLE IF NOT EXISTS whatsapp_item_aliases (
      alias_key VARCHAR(64) PRIMARY KEY,
      item_id INT NOT NULL,
      FOREIGN KEY (item_id) REFERENCES item_master(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS vendor_payment_details (
      vendor_id INT PRIMARY KEY,
      bank_name VARCHAR(255) NOT NULL DEFAULT '',
      account_no VARCHAR(100) NOT NULL DEFAULT '',
      ifsc_code VARCHAR(20) NOT NULL DEFAULT '',
      branch VARCHAR(255) NOT NULL DEFAULT '',
      upi_id VARCHAR(255) NOT NULL DEFAULT '',
      qr_image LONGTEXT NOT NULL,
      FOREIGN KEY (vendor_id) REFERENCES vendors(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS canteen_coupons (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_name VARCHAR(255) NOT NULL,
      meal_category VARCHAR(50) NOT NULL,
      variant VARCHAR(20) NOT NULL DEFAULT 'N/A',
      coupon_date DATE NOT NULL,
      coupon_time VARCHAR(10) NOT NULL,
      issued_by INT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      KEY idx_canteen_coupons_date (coupon_date),
      KEY idx_canteen_coupons_client (client_name)
    )`,
    `CREATE TABLE IF NOT EXISTS licence_agreements (
      id INT AUTO_INCREMENT PRIMARY KEY,
      record_type VARCHAR(20) NOT NULL,
      client_name VARCHAR(255) NOT NULL,
      licence_name VARCHAR(255) NOT NULL,
      licence_number VARCHAR(150) NOT NULL,
      date_of_issue DATE NOT NULL,
      expiry_date DATE NOT NULL,
      renewal_date DATE NOT NULL,
      validity_days INT NOT NULL DEFAULT 0,
      attachment_name VARCHAR(255) DEFAULT NULL,
      attachment LONGBLOB DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_licence_agreements_renewal (renewal_date),
      KEY idx_licence_agreements_client (client_name)
    )`,
    `CREATE TABLE IF NOT EXISTS employee_nominations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT NOT NULL,
      form_type VARCHAR(30) NOT NULL,
      date_of_submission DATE NOT NULL,
      place VARCHAR(100) DEFAULT 'Kolkata',
      eps_account_no VARCHAR(50) DEFAULT NULL,
      has_family VARCHAR(10) DEFAULT 'yes',
      parents_dependent VARCHAR(10) DEFAULT 'yes',
      religion VARCHAR(50) DEFAULT NULL,
      ticket_serial_no VARCHAR(50) DEFAULT NULL,
      date_of_appointment DATE DEFAULT NULL,
      date_of_superannuation DATE DEFAULT NULL,
      village VARCHAR(100) DEFAULT NULL,
      post_office VARCHAR(100) DEFAULT NULL,
      thana VARCHAR(100) DEFAULT NULL,
      district VARCHAR(100) DEFAULT NULL,
      state VARCHAR(100) DEFAULT NULL,
      pin_code VARCHAR(10) DEFAULT NULL,
      employer_name VARCHAR(150) DEFAULT 'DJ Hospitality & Facility Management Pvt Ltd',
      employer_designation VARCHAR(100) DEFAULT 'Authorized Signatory',
      employer_ref_no VARCHAR(100) DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS nomination_nominees (
      id INT AUTO_INCREMENT PRIMARY KEY,
      nomination_id INT NOT NULL,
      nominee_category VARCHAR(20) DEFAULT 'GENERAL',
      name VARCHAR(150) NOT NULL,
      address TEXT NOT NULL,
      relationship VARCHAR(50) NOT NULL,
      date_of_birth DATE DEFAULT NULL,
      age INT DEFAULT NULL,
      share_percentage DECIMAL(5,2) NOT NULL,
      share_is_auto BOOLEAN NOT NULL DEFAULT FALSE,
      guardian_name VARCHAR(150) DEFAULT NULL,
      guardian_relationship VARCHAR(50) DEFAULT NULL,
      guardian_address TEXT DEFAULT NULL
    )`,
    `ALTER TABLE nomination_nominees ADD COLUMN IF NOT EXISTS share_is_auto BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS da_amount DECIMAL(10,2) DEFAULT 0`,
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS marital_status VARCHAR(50) DEFAULT NULL`,
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS religion VARCHAR(100) DEFAULT NULL`,
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS email VARCHAR(255) DEFAULT NULL`,
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS identification_marks VARCHAR(500) DEFAULT ''`,
    `ALTER TABLE salary_records MODIFY COLUMN paid_on DATETIME NULL`,
    `CREATE TABLE IF NOT EXISTS employee_photos (
      employee_id INT PRIMARY KEY,
      photo_data LONGTEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    )`,
    `ALTER TABLE employees ADD COLUMN IF NOT EXISTS face_descriptor LONGTEXT DEFAULT NULL`,
    `ALTER TABLE client_names ADD COLUMN IF NOT EXISTS attendance_lat DECIMAL(10,7) DEFAULT NULL`,
    `ALTER TABLE client_names ADD COLUMN IF NOT EXISTS attendance_lng DECIMAL(10,7) DEFAULT NULL`,
    `ALTER TABLE client_names ADD COLUMN IF NOT EXISTS attendance_radius INT DEFAULT 200`,
    `ALTER TABLE client_names ADD COLUMN IF NOT EXISTS client_code VARCHAR(100) DEFAULT ''`,
    `CREATE TABLE IF NOT EXISTS daily_attendance_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT NOT NULL,
      client_name VARCHAR(500) NOT NULL,
      attendance_date DATE NOT NULL,
      status VARCHAR(10) NOT NULL DEFAULT 'P',
      scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      scanned_lat DECIMAL(10,7) DEFAULT NULL,
      scanned_lng DECIMAL(10,7) DEFAULT NULL,
      scanned_by VARCHAR(200) DEFAULT NULL,
      UNIQUE KEY uq_emp_date (employee_id, attendance_date),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS flash_messages (
      id INT AUTO_INCREMENT PRIMARY KEY,
      title VARCHAR(200) NOT NULL,
      message TEXT NOT NULL,
      type VARCHAR(20) DEFAULT 'info',
      is_active BOOLEAN DEFAULT TRUE,
      created_by VARCHAR(100) DEFAULT NULL,
      expires_at DATE DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS employee_webauthn_credentials (
      id INT AUTO_INCREMENT PRIMARY KEY,
      employee_id INT NOT NULL,
      credential_id TEXT NOT NULL,
      public_key LONGTEXT NOT NULL,
      counter INT NOT NULL DEFAULT 0,
      device_type VARCHAR(50) DEFAULT '',
      transports TEXT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS pec_ventures_rates (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month INT NOT NULL,
      year INT NOT NULL,
      red_label DECIMAL(10,3) DEFAULT '0',
      tata_tea DECIMAL(10,3) DEFAULT '0',
      coffee DECIMAL(10,3) DEFAULT '0',
      sugar DECIMAL(10,3) DEFAULT '0',
      ginger DECIMAL(10,3) DEFAULT '0',
      biscuit DECIMAL(10,3) DEFAULT '0',
      tea_cup DECIMAL(10,3) DEFAULT '0',
      green_elaychi DECIMAL(10,3) DEFAULT '0',
      green_tea DECIMAL(10,3) DEFAULT '0',
      black_salt DECIMAL(10,3) DEFAULT '0',
      milk DECIMAL(10,3) DEFAULT '0',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_pec_rate_month_year (month, year)
    )`,
    `CREATE TABLE IF NOT EXISTS pec_ventures_rate_changes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month INT NOT NULL,
      year INT NOT NULL,
      item VARCHAR(40) NOT NULL,
      rate DECIMAL(10,3) NOT NULL,
      UNIQUE KEY uq_pec_rate_change (year, month, item)
    )`,
    `CREATE TABLE IF NOT EXISTS pec_ventures_rate_lock (
      id INT PRIMARY KEY
    )`,
    `CREATE TABLE IF NOT EXISTS date_entry_rate_changes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client VARCHAR(40) NOT NULL,
      item VARCHAR(60) NOT NULL,
      month INT NOT NULL,
      year INT NOT NULL,
      rate DECIMAL(10,3) NOT NULL,
      UNIQUE KEY uq_date_entry_rate_change (client, item, year, month)
    )`,
    `CREATE TABLE IF NOT EXISTS banana_rates (
      id INT AUTO_INCREMENT PRIMARY KEY,
      effective_date VARCHAR(10) NOT NULL,
      rate DECIMAL(10,2) NOT NULL,
      UNIQUE KEY uq_banana_effective_date (effective_date)
    )`,
    `CREATE TABLE IF NOT EXISTS hul_snack_supply (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month INT NOT NULL,
      year INT NOT NULL,
      entry_date VARCHAR(10) NOT NULL,
      chips DECIMAL(10,2) NOT NULL DEFAULT 0,
      biscuit DECIMAL(10,2) NOT NULL DEFAULT 0,
      sugar DECIMAL(10,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_hul_snack_supply_date (entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS hul_snack_rates (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month INT NOT NULL,
      year INT NOT NULL,
      sugar_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
      UNIQUE KEY uq_hul_snack_rates_month (year, month)
    )`,
    `CREATE TABLE IF NOT EXISTS tec_special_orders (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month INT NOT NULL,
      year INT NOT NULL,
      sl_no INT NOT NULL,
      date_of_supply VARCHAR(20) DEFAULT '',
      particulars VARCHAR(500) NOT NULL DEFAULT '',
      qty DECIMAL(10,2) DEFAULT 0,
      rate_per_plate DECIMAL(10,2) DEFAULT 0,
      total DECIMAL(10,2) DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_tec_special_orders_month_year (year, month)
    )`,    `CREATE TABLE IF NOT EXISTS kpf_sugar_supply (
      id INT AUTO_INCREMENT PRIMARY KEY,
      month INT NOT NULL,
      year INT NOT NULL,
      sl_no INT NOT NULL,
      date_of_supply VARCHAR(20) DEFAULT '',
      particulars VARCHAR(500) NOT NULL DEFAULT '',
      qty DECIMAL(10,2) DEFAULT 0,
      rate_per_plate DECIMAL(10,2) DEFAULT 0,
      total DECIMAL(10,2) DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_kpf_sugar_supply_month_year (year, month)
    )`,
    `CREATE TABLE IF NOT EXISTS pec_custom_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      unit VARCHAR(20) NOT NULL DEFAULT 'pcs',
      rate DECIMAL(12,3) NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      UNIQUE KEY uq_pec_custom_items_name (name)
    )`,
    `CREATE TABLE IF NOT EXISTS pec_custom_item_qty (
      id INT AUTO_INCREMENT PRIMARY KEY,
      item_id INT NOT NULL,
      entry_date VARCHAR(10) NOT NULL,
      qty DECIMAL(12,3) NOT NULL DEFAULT 0,
      rate DECIMAL(12,3) NOT NULL DEFAULT 0,
      UNIQUE KEY uq_pec_custom_item_qty (item_id, entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS client_forms (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      name VARCHAR(100) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      UNIQUE KEY uq_client_forms_name (client_id, name)
    )`,
    `CREATE TABLE IF NOT EXISTS client_form_fields (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      form_id INT NULL,
      label VARCHAR(100) NOT NULL,
      rate DECIMAL(12,3) NOT NULL DEFAULT 0,
      sort_order INT NOT NULL DEFAULT 0,
      active TINYINT(1) NOT NULL DEFAULT 1,
      UNIQUE KEY uq_client_form_fields_form_label (form_id, label)
    )`,
    `CREATE TABLE IF NOT EXISTS client_form_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      field_id INT NOT NULL,
      entry_date VARCHAR(10) NOT NULL,
      qty DECIMAL(12,3) NOT NULL DEFAULT 0,
      rate DECIMAL(12,3) NOT NULL DEFAULT 0,
      UNIQUE KEY uq_client_form_entries (field_id, entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS client_coupon_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      entry_date VARCHAR(10) NOT NULL,
      coupon_type VARCHAR(10) NOT NULL,
      employee_count INT NOT NULL DEFAULT 0,
      contractor_count INT NOT NULL DEFAULT 0,
      UNIQUE KEY uq_client_coupon_entry (client_id, entry_date, coupon_type),
      KEY idx_client_coupon_date (client_id, entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS client_requisition_amounts (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      month INT NOT NULL,
      year INT NOT NULL,
      sl_no INT NOT NULL,
      date_of_supply VARCHAR(10) NOT NULL DEFAULT '',
      particulars VARCHAR(255) NOT NULL DEFAULT '',
      qty DECIMAL(12,3) NOT NULL DEFAULT 0,
      rate_per_plate DECIMAL(12,2) NOT NULL DEFAULT 0,
      total DECIMAL(12,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_client_requisition_period (client_id, year, month)
    )`,
    `CREATE TABLE IF NOT EXISTS menu_category_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      category_name VARCHAR(100) NOT NULL,
      item_name VARCHAR(200) NOT NULL,
      UNIQUE KEY uq_menu_cat_item (category_name, item_name)
    )`,
    `CREATE TABLE IF NOT EXISTS fixed_assets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      asset_tag VARCHAR(100) NOT NULL,
      name VARCHAR(255) NOT NULL,
      purchase_date VARCHAR(10) NOT NULL,
      vendor VARCHAR(255) DEFAULT '',
      category VARCHAR(100) DEFAULT '',
      location VARCHAR(200) DEFAULT '',
      cost DECIMAL(12,2) DEFAULT '0',
      depreciation_percent DECIMAL(5,2) DEFAULT '0',
      status VARCHAR(30) DEFAULT 'Active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_fixed_asset_tag (asset_tag)
    )`,
    `CREATE TABLE IF NOT EXISTS fixed_asset_options (
      id INT AUTO_INCREMENT PRIMARY KEY,
      option_type VARCHAR(20) NOT NULL,
      name VARCHAR(200) NOT NULL,
      UNIQUE KEY uq_fa_option (option_type, name)
    )`,
    `INSERT IGNORE INTO fixed_asset_options (option_type, name) VALUES
      ('category','Kitchen Equipment'),('category','Refrigeration'),('category','Dining Furniture'),('category','POS & Electronics'),('category','Other'),
      ('location','Main Kitchen'),('location','Dining Hall A'),('location','Dining Hall B'),('location','Cold Storage Unit'),('location','Counter POS')`,
    `CREATE TABLE IF NOT EXISTS grocery_expenses (
      id INT AUTO_INCREMENT PRIMARY KEY,
      entry_date DATE NOT NULL,
      item_name VARCHAR(300) NOT NULL,
      quantity VARCHAR(50) DEFAULT '',
      cost DECIMAL(12,2) NOT NULL DEFAULT 0,
      payer VARCHAR(200) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS payment_outs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      vendor_name VARCHAR(200) NOT NULL,
      payment_date DATE NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      utr_no VARCHAR(100) DEFAULT '',
      allocated_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      created_by VARCHAR(200) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `ALTER TABLE purchase_invoice_payments ADD COLUMN IF NOT EXISTS payment_out_id INT NULL`,
    `ALTER TABLE purchase_invoice_items ADD COLUMN IF NOT EXISTS mfg_date VARCHAR(10) NULL`,
    `ALTER TABLE purchase_invoice_items ADD COLUMN IF NOT EXISTS expiry_date VARCHAR(10) NULL`,
    `ALTER TABLE payment_outs ADD COLUMN IF NOT EXISTS client_name VARCHAR(200) DEFAULT ''`,
    `CREATE TABLE IF NOT EXISTS tax_invoices (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_number VARCHAR(50) NOT NULL,
      invoice_date VARCHAR(10) NOT NULL,
      po_number VARCHAR(100) DEFAULT '',
      po_date VARCHAR(10) DEFAULT '',
      vendor_code VARCHAR(50) DEFAULT '',
      bill_to_name VARCHAR(255) NOT NULL,
      bill_to_address TEXT,
      place_of_supply VARCHAR(100) DEFAULT '',
      bill_to_gstin VARCHAR(30) DEFAULT '',
      ship_to_name VARCHAR(255) DEFAULT '',
      ship_to_address TEXT,
      notes TEXT,
      created_by TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS tax_invoice_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      invoice_id INT NOT NULL,
      item_name VARCHAR(255) NOT NULL,
      description TEXT,
      hsn VARCHAR(20) DEFAULT '',
      quantity DECIMAL(12,2) DEFAULT '0',
      uom VARCHAR(30) DEFAULT '',
      rate DECIMAL(12,2) DEFAULT '0',
      igst_percent DECIMAL(5,2) DEFAULT '0',
      FOREIGN KEY (invoice_id) REFERENCES tax_invoices(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS quotations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      quotation_no VARCHAR(100) DEFAULT '',
      quotation_date VARCHAR(10) NOT NULL,
      quotation_thru VARCHAR(200) DEFAULT '',
      client_name VARCHAR(500) DEFAULT '',
      total_amount DECIMAL(14,2) DEFAULT '0',
      status VARCHAR(20) NOT NULL DEFAULT 'open',
      remarks TEXT,
      created_by VARCHAR(200) DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS quotation_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      quotation_id INT NOT NULL,
      item_name VARCHAR(500) DEFAULT '',
      qty DECIMAL(12,2) DEFAULT '0',
      rate DECIMAL(12,2) DEFAULT '0',
      amount DECIMAL(14,2) DEFAULT '0',
      FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE
    )`,
    `UPDATE quotations SET quotation_no = CONCAT('DJ-GEN-00-Q', LPAD(id, 3, '0')) WHERE quotation_no = ''`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS po_number VARCHAR(100) DEFAULT ''`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS po_date VARCHAR(10) DEFAULT ''`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS po_id INT NULL`,
    `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS closed TINYINT(1) NOT NULL DEFAULT 0`,
    `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS close_remarks TEXT NULL`,
    `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP NULL`,
    `ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS closed_by TEXT NULL`,
    `ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS po_ids VARCHAR(255) NULL`,
    `ALTER TABLE hul_special_orders ADD COLUMN IF NOT EXISTS order_type VARCHAR(20) NOT NULL DEFAULT 'Canteen'`,
    `ALTER TABLE tec_special_orders ADD COLUMN IF NOT EXISTS order_type VARCHAR(20) NOT NULL DEFAULT 'Canteen'`,
    `ALTER TABLE tax_invoices MODIFY COLUMN po_number VARCHAR(500) DEFAULT ''`,
    `ALTER TABLE tax_invoices MODIFY COLUMN po_date VARCHAR(255) DEFAULT ''`,
    `ALTER TABLE quotations ADD UNIQUE INDEX uq_quotation_no (quotation_no)`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS quotation_type VARCHAR(20) NOT NULL DEFAULT 'item'`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS gst_percent DECIMAL(5,2) NOT NULL DEFAULT 0`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS service_charge_percent DECIMAL(5,2) NOT NULL DEFAULT 0`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS subject VARCHAR(300) NOT NULL DEFAULT ''`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS attention VARCHAR(200) NOT NULL DEFAULT ''`,
    `ALTER TABLE quotations ADD COLUMN IF NOT EXISTS salutation VARCHAR(50) NOT NULL DEFAULT 'Dear Sir/Madam,'`,
    `CREATE TABLE IF NOT EXISTS contractors (
      id INT AUTO_INCREMENT PRIMARY KEY,
      vendor_code VARCHAR(50) NOT NULL,
      name VARCHAR(200) NOT NULL,
      client_name VARCHAR(200) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_contractor_code (vendor_code)
    )`,
    `CREATE TABLE IF NOT EXISTS contractor_meal_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      entry_date VARCHAR(10) NOT NULL,
      month INT NOT NULL,
      year INT NOT NULL,
      contractor_id INT NOT NULL,
      meal_type VARCHAR(20) NOT NULL,
      qty INT NOT NULL DEFAULT 0,
      bill_no VARCHAR(50) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cme (contractor_id, month, year, meal_type)
    )`,
    `INSERT IGNORE INTO contractors (vendor_code, name, client_name) VALUES
      ('DJ-SKI-001','Aashirbad Enterprise','Cipla Limited'),
      ('DJ-SKI-002','Apprentice','Cipla Limited'),
      ('DJ-SKI-003','Energy Plus','Cipla Limited'),
      ('DJ-SKI-004','GESWARCO-OP. SOCIETY LTD.','Cipla Limited'),
      ('DJ-SKI-005','HR Suman','Cipla Limited'),
      ('DJ-SKI-006','Ishori Devi Sharma','Cipla Limited'),
      ('DJ-SKI-007','Kanchan Enterprise','Cipla Limited'),
      ('DJ-SKI-008','People Strong','Cipla Limited'),
      ('DJ-SKI-009','Rajen Gurung','Cipla Limited'),
      ('DJ-SKI-010','Ranjit Pradhan','Cipla Limited'),
      ('DJ-SKI-011','Sunrise Management Services','Cipla Limited'),
      ('DJ-SKI-012','TeamLease Pvt. Ltd','Cipla Limited'),
      ('DJ-SKI-013','Teekay Management','Cipla Limited'),
      ('DJ-SKI-014','Red Health','Cipla Limited'),
      ('DJ-SKI-015','QUESS','Cipla Limited'),
      ('DJ-SKI-016','CW HR','Cipla Limited'),
      ('DJ-SKI-017','HR','Cipla Limited'),
      ('DJ-SKI-018','Ishori Devi Shram','Cipla Limited'),
      ('DJ-SKI-020','M/s Hari Limboo','Cipla Limited'),
      ('DJ-SKI-021','Blue Spring (Quess)','Cipla Limited'),
      ('DJ-SKI-022','Medi Assist','Cipla Limited'),
      ('DJ-SKI-023','Indus Systems & Services Pvt. Ltd.','Cipla Limited'),
      ('DJ-SKI-024','M/s.BLUSPRING ENTERPRISES LIMITED','Cipla Limited'),
      ('DJ-SKI-025','G S COMPUTECH PRIVATE LIMITED','Cipla Limited')`,
    `ALTER TABLE contractor_meal_entries ADD COLUMN IF NOT EXISTS rate DECIMAL(10,2) NOT NULL DEFAULT 0`,
    `ALTER TABLE contractors ADD COLUMN IF NOT EXISTS mobile VARCHAR(20) NOT NULL DEFAULT ''`,
    `ALTER TABLE contractors ADD COLUMN IF NOT EXISTS address VARCHAR(300) NOT NULL DEFAULT ''`,
    `CREATE TABLE IF NOT EXISTS contractor_payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      contractor_id INT NOT NULL,
      payment_date VARCHAR(10) NOT NULL,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      note VARCHAR(300) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      KEY idx_cp_contractor (contractor_id)
    )`,
    `CREATE TABLE IF NOT EXISTS contractor_contract_bills (
      id INT AUTO_INCREMENT PRIMARY KEY,
      contractor_id INT NOT NULL,
      month INT NOT NULL,
      year INT NOT NULL,
      bill_period VARCHAR(100) NOT NULL DEFAULT '',
      bill_no VARCHAR(100) NOT NULL DEFAULT '',
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ccb_contractor_period (contractor_id, month, year),
      KEY idx_ccb_period (year, month)
    )`,
    `ALTER TABLE ubl_date_entries ADD COLUMN IF NOT EXISTS contractor_breakfast INT NOT NULL DEFAULT 0`,
    `ALTER TABLE ubl_date_entries ADD COLUMN IF NOT EXISTS manpower_amount DECIMAL(14,2) NOT NULL DEFAULT 0`,
    `CREATE TABLE IF NOT EXISTS ubl_f3_contractors (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ubl_f3_contractor_name (name)
    )`,
    `CREATE TABLE IF NOT EXISTS ubl_f3_meal_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      entry_date VARCHAR(10) NOT NULL,
      contractor_id INT NOT NULL,
      meal_type VARCHAR(20) NOT NULL,
      qty INT NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_ubl_f3_entry (entry_date, contractor_id, meal_type),
      KEY idx_ubl_f3_date (entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS ubl_f3_meal_types (
      meal_type VARCHAR(20) NOT NULL PRIMARY KEY,
      enabled TINYINT(1) NOT NULL DEFAULT 0
    )`,
    `INSERT IGNORE INTO ubl_f3_meal_types (meal_type, enabled) VALUES
      ('breakfast',1),('lunch',0),('evening_snacks',0),('dinner',0)`,
    `CREATE TABLE IF NOT EXISTS meal_diners (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_name VARCHAR(255) NOT NULL DEFAULT '',
      diner_code VARCHAR(30) NOT NULL,
      old_employee_id VARCHAR(30) NOT NULL DEFAULT '',
      name VARCHAR(255) NOT NULL DEFAULT '',
      company_name VARCHAR(255) NOT NULL DEFAULT '',
      department VARCHAR(255) NOT NULL DEFAULT '',
      shift_name VARCHAR(255) NOT NULL DEFAULT '',
      food_preference VARCHAR(255) NOT NULL DEFAULT '',
      designation VARCHAR(255) NOT NULL DEFAULT '',
      mobile VARCHAR(20) NOT NULL DEFAULT '',
      diner_type VARCHAR(30) NOT NULL DEFAULT 'regular',
      notes VARCHAR(500) NOT NULL DEFAULT '',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_by INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_meal_diners_client_code (client_name, diner_code),
      KEY idx_meal_diners_name (name)
    )`,
    `CREATE TABLE IF NOT EXISTS meal_register_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_name VARCHAR(255) NOT NULL DEFAULT '',
      entry_date DATE NOT NULL,
      diner_code VARCHAR(30) NOT NULL,
      diner_name VARCHAR(255) NOT NULL DEFAULT '',
      meal_type VARCHAR(10) NOT NULL,
      morning_cash DECIMAL(10,2) NOT NULL DEFAULT 0,
      lunch_cash DECIMAL(10,2) NOT NULL DEFAULT 0,
      original_due DECIMAL(10,2) NOT NULL DEFAULT 0,
      original_return DECIMAL(10,2) NOT NULL DEFAULT 0,
      due_settled TINYINT(1) NOT NULL DEFAULT 0,
      return_settled TINYINT(1) NOT NULL DEFAULT 0,
      legacy_uid BIGINT NULL,
      created_by INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_meal_entry_day_diner (client_name, entry_date, diner_code),
      KEY idx_meal_entry_date (entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS meal_register_tp_entries (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_name VARCHAR(255) NOT NULL DEFAULT '',
      entry_date DATE NOT NULL,
      meal_code VARCHAR(20) NOT NULL,
      qty INT NOT NULL,
      unit_price DECIMAL(10,2) NOT NULL,
      total_amount DECIMAL(10,2) NOT NULL,
      legacy_uid BIGINT NULL,
      created_by INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      KEY idx_meal_tp_date (entry_date)
    )`,
    `CREATE TABLE IF NOT EXISTS meal_register_tp_rate_history (
      effective_from DATE NOT NULL PRIMARY KEY,
      veg_rate DECIMAL(10,2) NOT NULL,
      egg_rate DECIMAL(10,2) NOT NULL,
      fish_rate DECIMAL(10,2) NOT NULL,
      chicken_rate DECIMAL(10,2) NOT NULL,
      outside_rate DECIMAL(10,2) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `INSERT IGNORE INTO meal_register_tp_rate_history
      (effective_from, veg_rate, egg_rate, fish_rate, chicken_rate, outside_rate)
      VALUES ('2027-01-01', 40, 50, 60, 70, 80)`,
    `CREATE TABLE IF NOT EXISTS client_item_rate_history (
      id INT AUTO_INCREMENT PRIMARY KEY,
      client_id INT NOT NULL,
      item_id INT NOT NULL,
      rate DECIMAL(12,3) NOT NULL,
      effective_from DATE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_client_item_effective (client_id, item_id, effective_from),
      KEY idx_client_item_effective_lookup (client_id, item_id, effective_from)
    )`,
  ];
  for (const sql of migrations) {
    try { await pool.execute(sql); } catch (e: any) { console.log('[db] migration note:', e.message?.slice(0, 80)); }
  }
  await pool.execute(`CREATE TABLE IF NOT EXISTS ubl_manpower_amounts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    month INT NOT NULL,
    year INT NOT NULL,
    amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_ubl_manpower_month_year (year, month)
  )`);
  await pool.execute(`INSERT INTO ubl_manpower_amounts (month, year, amount)
    SELECT billing_month, billing_year, SUM(manpower_amount)
    FROM (
      SELECT
        CASE WHEN DAY(entry_date) >= 21 THEN MONTH(entry_date)
          ELSE IF(MONTH(entry_date) = 1, 12, MONTH(entry_date) - 1) END AS billing_month,
        CASE WHEN DAY(entry_date) >= 21 THEN YEAR(entry_date)
          ELSE IF(MONTH(entry_date) = 1, YEAR(entry_date) - 1, YEAR(entry_date)) END AS billing_year,
        manpower_amount
      FROM ubl_date_entries
    ) AS legacy_manpower
    GROUP BY billing_month, billing_year
    HAVING SUM(manpower_amount) <> 0
    ON DUPLICATE KEY UPDATE amount = ubl_manpower_amounts.amount`);
  for (const [column, definition] of [
    ["old_employee_id", "VARCHAR(30) NOT NULL DEFAULT ''"],
    ["shift_name", "VARCHAR(255) NOT NULL DEFAULT ''"],
    ["food_preference", "VARCHAR(255) NOT NULL DEFAULT ''"],
  ]) {
    const [columns]: any = await pool.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'meal_diners' AND COLUMN_NAME = ?",
      [column],
    );
    if (!columns.length) await pool.execute(`ALTER TABLE meal_diners ADD COLUMN ${column} ${definition}`);
  }
  for (const [table, column, definition] of [
    ["meal_register_entries", "payment_method", "VARCHAR(10) NULL"],
    ["meal_register_entries", "initial_payment_amount", "DECIMAL(10,2) NULL"],
    ["meal_register_tp_entries", "payment_method", "VARCHAR(10) NULL"],
  ]) {
    const [columns]: any = await pool.query(
      "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
      [table, column],
    );
    if (!columns.length) {
      try {
        await pool.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      } catch (error: any) {
        if (error?.code !== "ER_DUP_FIELDNAME") throw error;
      }
      for (const [column, definition] of [
        ["income_tp_lunch_outside_cash_qty", "DECIMAL(10,2) NOT NULL DEFAULT 0"],
        ["income_tp_lunch_outside_online_qty", "DECIMAL(10,2) NOT NULL DEFAULT 0"],
      ]) {
        const [columns]: any = await pool.query(
          "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cash_seals' AND COLUMN_NAME = ?",
          [column],
        );
        if (!columns.length) {
          try {
            await pool.execute(`ALTER TABLE cash_seals ADD COLUMN ${column} ${definition}`);
          } catch (error: any) {
            if (error?.code !== "ER_DUP_FIELDNAME") throw error;
          }
        }
      }
    }
  }
  await pool.execute(`CREATE TABLE IF NOT EXISTS meal_register_payment_transactions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    entry_id INT NOT NULL,
    client_name VARCHAR(255) NOT NULL,
    action VARCHAR(20) NOT NULL,
    kind VARCHAR(10) NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    payment_method VARCHAR(10) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY idx_meal_payment_entry (client_name, entry_id, id)
  )`);
  await pool.execute(`CREATE TABLE IF NOT EXISTS meal_register_snack_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_name VARCHAR(255) NOT NULL,
    entry_date DATE NOT NULL,
    diner_code VARCHAR(30) NOT NULL,
    diner_name VARCHAR(255) NOT NULL,
    snack_type VARCHAR(10) NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    payment_method VARCHAR(10) NOT NULL,
    created_by INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_meal_snack_day_diner (client_name, entry_date, diner_code, snack_type)
  )`);
  await pool.execute(`CREATE TABLE IF NOT EXISTS meal_register_anonymous_breakfast (
    id INT AUTO_INCREMENT PRIMARY KEY,
    client_name VARCHAR(255) NOT NULL,
    entry_date DATE NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    payment_method VARCHAR(10) NOT NULL,
    created_by INT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY idx_meal_anonymous_breakfast_date (client_name, entry_date)
  )`);
  await pool.execute(`CREATE TABLE IF NOT EXISTS daily_entry_locks (
    form_name VARCHAR(80) NOT NULL,
    entry_date DATE NOT NULL,
    scope1 VARCHAR(100) NOT NULL,
    scope2 VARCHAR(20) NOT NULL,
    PRIMARY KEY (form_name, entry_date, scope1, scope2)
  )`);
  await pool.execute(`ALTER TABLE client_names ADD COLUMN IF NOT EXISTS branches JSON DEFAULT NULL`);
  await pool.execute(`ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS branch_name VARCHAR(255) NULL`);
  await pool.execute(`ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS branch_address TEXT NULL`);
  await pool.execute(`ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS branch_gst_no VARCHAR(500) NULL`);

  try {
    await pool.execute(`ALTER TABLE skill_wage_rates ADD COLUMN IF NOT EXISTS state_name VARCHAR(100) NOT NULL DEFAULT ''`);
  } catch (error) {
    throw new Error("[db] Failed to migrate skill_wage_rates.state_name", { cause: error });
  }

  try {
    await pool.execute(`ALTER TABLE client_form_fields ADD COLUMN IF NOT EXISTS form_id INT NULL`);
    await pool.execute(`
      INSERT IGNORE INTO client_forms (client_id, name, sort_order)
      SELECT DISTINCT client_id, 'Form 1', 1 FROM client_form_fields
    `);
    await pool.execute(`
      UPDATE client_form_fields f
      JOIN client_forms cf ON cf.client_id = f.client_id AND cf.name = 'Form 1'
      SET f.form_id = cf.id
      WHERE f.form_id IS NULL
    `);
    const [indexes]: any = await pool.query(`
      SELECT DISTINCT index_name AS indexName
      FROM information_schema.statistics
      WHERE table_schema = DATABASE() AND table_name = 'client_form_fields'
        AND index_name IN ('uq_client_form_fields', 'uq_client_form_fields_form_label')
    `);
    const indexNames = (indexes as any[]).map((r: any) => r.indexName);
    if (indexNames.includes('uq_client_form_fields')) {
      await pool.execute(`ALTER TABLE client_form_fields DROP INDEX uq_client_form_fields`);
    }
    if (!indexNames.includes('uq_client_form_fields_form_label')) {
      await pool.execute(`ALTER TABLE client_form_fields ADD UNIQUE INDEX uq_client_form_fields_form_label (form_id, label)`);
    }
  } catch (e: any) { console.log('[db] client form migration note:', e.message?.slice(0, 120)); }

  // Seed the default PEC Ventures rate row and lock (snapshot) every month that already has
  // saved entries, using the original hardcoded rates. This guarantees that previously-saved
  // months never change when an admin updates rates later. Idempotent: only fills missing rows.
  try {
    const [defRows]: any = await pool.query(`SELECT id FROM pec_ventures_rates WHERE month=0 AND year=0 LIMIT 1`);
    if (!defRows.length) {
      await pool.execute(
        `INSERT INTO pec_ventures_rates (month,year,red_label,tata_tea,coffee,sugar,ginger,biscuit,tea_cup,green_elaychi,green_tea,black_salt,milk)
         VALUES (0,0,620,310,5.5,48,180,5,0.8,3.6,120,115,28)`,
      );
    }
    const [defArr]: any = await pool.query(`SELECT * FROM pec_ventures_rates WHERE month=0 AND year=0 LIMIT 1`);
    const d = defArr[0];
    if (d) {
      const [missing]: any = await pool.query(
        `SELECT DISTINCT e.month AS month, e.year AS year
         FROM pec_ventures_entries e
         LEFT JOIN pec_ventures_rates r ON r.month = e.month AND r.year = e.year
         WHERE r.id IS NULL`,
      );
      for (const m of missing) {
        const { ensurePecRates } = await import("./pec-rate-history");
        await ensurePecRates(m.month, m.year);
      }
    }
  } catch (e: any) { console.log('[db] pec rates backfill note:', e.message?.slice(0, 120)); }

  // Seed the Banana expense rate schedule: ₹4.50 historically, ₹5.00 from 1 July 2026.
  // Idempotent: only seeds when the table is empty so admin edits are never overwritten.
  try {
    const [rows]: any = await pool.query(`SELECT COUNT(*) AS c FROM banana_rates`);
    if (!rows[0] || Number(rows[0].c) === 0) {
      await pool.execute(
        `INSERT INTO banana_rates (effective_date, rate) VALUES ('2000-01-01', 4.50), ('2026-07-01', 5.00)`,
      );
    }
  } catch (e: any) { console.log('[db] banana rates seed note:', e.message?.slice(0, 120)); }

  try {
    const { seedRateHistory } = await import("./rate-history");
    await seedRateHistory();
  } catch (e: any) { console.log('[db] rate history backfill note:', e.message?.slice(0, 120)); }
}

export const dbReady = initPool();
