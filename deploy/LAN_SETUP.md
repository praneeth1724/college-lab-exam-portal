# LAN Deployment & Setup Guide
## College Computer Lab Examination Portal

This portal is **100% offline-first** and designed to serve **100+ simultaneous students per batch** from a single host machine over a local Ethernet LAN.

---

## 1. Prerequisites on the Lab Host Machine
- **Node.js v20+** (`node -v`)
- **Wired Gigabit Ethernet** connected to the lab switch (avoid Wi-Fi for 100+ PCs)
- Minimum recommended host specs: 4 CPU cores, 8 GB RAM, SSD storage (with enough free space for student submissions)

---

## 2. Quick Single-Command Installation & Startup

```bash
# 1. Install dependencies for both backend and frontend
npm run setup

# 2. (Optional) Create local environment config
cp .env.example .env
# Edit .env to change ADMIN_USERNAME, ADMIN_PASSWORD, COLLEGE name, etc.

# 3. Build the offline React production bundle
npm run build

# 4. Start the entire portal on 0.0.0.0:3000
npm start
```

> Default Examiner Login (unless changed in `.env`):
> - URL: `http://<HOST_LAN_IP>:3000/admin/login`
> - Username: `admin`
> - Password: `Admin@2026`

Students open: `http://<HOST_LAN_IP>:3000`

*(If using Nginx on port 80, students simply open `http://<HOST_LAN_IP>` with no port number.)*

---

## 3. Assigning a Static LAN IP

### Linux (Ubuntu / Debian — Netplan)
1. Identify the Ethernet interface:
   ```bash
   ip addr show
   ```
2. Edit `/etc/netplan/01-netcfg.yaml` (replace `eth0` and subnet with your lab's network):
   ```yaml
   network:
     version: 2
     ethernets:
       eth0:
         dhcp4: false
         addresses:
           - 192.168.10.10/24
         routes:
           - to: default
             via: 192.168.10.1
   ```
3. Apply changes:
   ```bash
   sudo netplan apply
   ```

### Windows 10 / 11
1. Press `Win + R`, run `ncpa.cpl`.
2. Right-click your **Ethernet** adapter → **Properties**.
3. Select **Internet Protocol Version 4 (TCP/IPv4)** → **Properties**.
4. Choose **Use the following IP address**:
   - **IP address:** `192.168.10.10`
   - **Subnet mask:** `255.255.255.0`
   - **Default gateway:** `192.168.10.1`
5. Click **OK** to save.

---

## 4. Firewall Configuration

### Linux (`ufw`)
```bash
# Direct Node.js mode (port 3000)
sudo ufw allow 3000/tcp comment "Lab Exam Portal"

# If using Nginx reverse proxy (port 80)
sudo ufw allow 80/tcp comment "Lab Exam Portal Nginx"

sudo ufw reload
sudo ufw status
```

### Windows Defender Firewall (PowerShell as Administrator)
```powershell
# Direct Node.js mode (port 3000)
New-NetFirewallRule -DisplayName "Lab Exam Portal (3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private,Domain

# Optional Nginx mode (port 80)
New-NetFirewallRule -DisplayName "Lab Exam Portal Nginx (80)" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -Profile Private,Domain
```

---

## 5. Optional Nginx Reverse Proxy (Port 80)

On Ubuntu/Debian:
```bash
sudo apt-get update && sudo apt-get install -y nginx
sudo cp deploy/nginx.conf /etc/nginx/sites-available/lab-exam-portal
sudo ln -sf /etc/nginx/sites-available/lab-exam-portal /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl restart nginx
```

Express is pre-configured with `TRUST_PROXY=loopback` so real student LAN IP addresses forwarded by Nginx are preserved for IP session locking, while preventing direct LAN clients on port `3000` from spoofing `X-Forwarded-For`.

### Optional: Enable HTTPS / TLS on Shared Lab Switches
To encrypt Examiner logins and session cookies over Ethernet LAN:
```bash
sudo mkdir -p /etc/nginx/ssl
sudo openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout /etc/nginx/ssl/lab-portal.key \
  -out /etc/nginx/ssl/lab-portal.crt \
  -subj "/CN=192.168.10.10" \
  -addext "subjectAltName=IP:192.168.10.10"
```
Then uncomment the `443 ssl` server block in `deploy/nginx.conf`, set `COOKIE_SECURE=true` in `.env`, and restart both Nginx and the portal.

---

## 6. Daily Multi-Batch Exam Checklist
1. **Before Lab:** Log in to `/admin/login` and change the default password (`Admin@2026`) in **Institution Settings**.
   - Set **Institution Settings** (College Name, Department, prefix `2609`).
   - Upload the master **Student Roster** (`.xlsx` or `.csv`) in **Students / Roster**.
   - Create **Questions** with media attachments and tags (e.g., `Batch-1`, `Batch-2`, or `ALL`).
   - Schedule batches in **Batch Scheduler** (Strict Roster Mode is enabled by default; optionally set a per-batch **Access PIN** to prevent pre-exam seat squatting).
2. **During Exam:** Monitor **Live Monitor** (`/admin`). Use **Unlock IP Session** if a PC crashes and a student moves to another seat. Use **+10 Min** if extra time is granted. Review security actions in **Recent Examiner Audit Log** under **Institution Settings**.
3. **After Exam:** Open **Post-Exam Archives** (`/admin/archives`) and click **Download All Batches for [Date] (.ZIP)** for a single archive containing `full_day_master_report.csv`, per-batch `batch_report.csv`, and all student folders.

---

## 7. Data Backup Locations
Back up both directories after each exam day:
- SQLite Database (WAL mode): `server/data/exam_portal.db` (+ `.db-wal` / `.db-shm` while running)
- Uploaded Media & Student Submissions: `server/storage/`
