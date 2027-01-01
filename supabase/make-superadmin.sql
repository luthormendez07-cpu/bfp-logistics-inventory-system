-- Register on the website first. Then put your username below and press Run.
-- Use 'admin' instead of 'superadmin' to make someone an Admin.
update public.profiles
set access = 'superadmin'
where lower(username) = lower('YOUR_USERNAME')
returning username, access;
