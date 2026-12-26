CREATE INDEX bookings_unit ON bookings(unit_id,status,start,end);
CREATE INDEX bookings_student ON bookings(student_id,status,start,end);
CREATE INDEX bookings_end ON bookings(status,end);
CREATE INDEX fees_month ON fees(month,student_id);
CREATE INDEX students_name ON students(name COLLATE NOCASE);
CREATE INDEX inquiries_status ON inquiries(status,id);
