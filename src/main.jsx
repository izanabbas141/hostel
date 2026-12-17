import React, {useEffect, useState} from "react";
import {createRoot} from "react-dom/client";
import {BrowserRouter, Link} from "react-router-dom";
import {AnimatePresence, motion} from "framer-motion";
import {
  ArrowRight, ArrowUpRight, BedDouble, Building2, Check, ChevronDown,
  ChevronLeft, ChevronRight, Clock3, Coffee, Compass, House, KeyRound,
  Mail, MapPin, Menu, MessageCircle, Moon, ParkingSquare, Phone, ShieldCheck,
  Sparkles, Star, Sun, Users, Wifi, X, Zap
} from "lucide-react";
import "./index.css";
import Admin, {api} from "./Admin";

const CONFIG = {
  phone: "+92 XXX XXXXXXX",
  whatsapp: "92XXXXXXXXXX",
  email: "info@example.com",
  address: "Islamabad, Pakistan",
  mapsUrl: "#",
};

const heroSlides = [
  {
    image:"https://images.unsplash.com/photo-1600607687939-ce8a6c25118c?auto=format&fit=crop&w=2200&q=85",
    eyebrow:"COMFORT • SECURITY • COMMUNITY",
    title:"Your Home Away From Home",
    text:"Premium, comfortable and secure accommodation for boys in Islamabad."
  },
  {
    image:"https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?auto=format&fit=crop&w=2200&q=85",
    eyebrow:"BUILT FOR BETTER LIVING",
    title:"Comfort Designed For You",
    text:"Well-furnished rooms designed for comfortable living and productive study."
  },
  {
    image:"https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?auto=format&fit=crop&w=2200&q=85",
    eyebrow:"LIVE • CONNECT • BELONG",
    title:"A Place That Feels Right",
    text:"A welcoming environment for students and professionals."
  },
  {
    image:"https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=2200&q=85",
    eyebrow:"SPACE • PRIVACY • FLEXIBILITY",
    title:"More Space. More Privacy.",
    text:"Explore comfortable flats for residents looking for independent living."
  },
  {
    image:"https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=2200&q=85",
    eyebrow:"STUDY • WORK • RELAX",
    title:"Everything In One Place",
    text:"A convenient living experience designed around your everyday routine."
  }
];

const rooms = [
  {id:1,type:"Hostel",name:"Single Room",desc:"Private, practical accommodation for focused living.",image:"https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=1000&q=80",features:["Private room","Comfortable bed","Study table","Wardrobe","Wi-Fi","Power backup"]},
  {id:2,type:"Hostel",name:"Shared Room",desc:"A comfortable shared setup with the essentials close at hand.",image:"https://images.unsplash.com/photo-1554995207-c18c203602cb?auto=format&fit=crop&w=1000&q=80",features:["Shared accommodation","Comfortable beds","Study area","Wardrobe","Wi-Fi","Common facilities"]},
  {id:3,type:"Hostel",name:"Premium Room",desc:"Extra space and refined furniture for a more elevated stay.",image:"https://images.unsplash.com/photo-1618220179428-22790b461013?auto=format&fit=crop&w=1000&q=80",features:["Spacious room","Premium furniture","Study/work area","Wardrobe","Wi-Fi","Additional comfort"]}
];

const flats = [
  {id:4,type:"Flats",name:"Studio Flat",desc:"A compact independent setup for flexible everyday living.",image:"https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=1000&q=80",features:["Private living space","Bedroom area","Kitchen","Bathroom","Wi-Fi","Furnished options"]},
  {id:5,type:"Flats",name:"1-Bed Flat",desc:"A balanced one-bedroom layout with room to live independently.",image:"https://images.unsplash.com/photo-1600566753190-17f0baa2a6c3?auto=format&fit=crop&w=1000&q=80",features:["Bedroom","Living area","Kitchen","Bathroom","Furnished options","Parking"]},
  {id:6,type:"Flats",name:"2-Bed Flat",desc:"A spacious option with separate bedrooms and a comfortable living area.",image:"https://images.unsplash.com/photo-1600607688969-a5bfcd646154?auto=format&fit=crop&w=1000&q=80",features:["Two bedrooms","Living room","Kitchen","Bathroom","Spacious layout","Parking"]}
];

const facilities = [
  [ShieldCheck,"24/7 Security","A security-focused environment for residents."],
  [Wifi,"High-Speed Wi-Fi","Stay connected for study, work and entertainment."],
  [BedDouble,"Furnished Rooms","Practical furniture for comfortable daily living."],
  [Zap,"Power Backup","Keep essential routines running during outages."],
  [Sparkles,"Clean Environment","Well-maintained spaces for everyday comfort."],
  [ParkingSquare,"Parking","Convenient parking options, subject to availability."],
  [Coffee,"Dining Area","A practical space for meals and social time."],
  [House,"Common Spaces","Useful areas to relax, connect and unwind."],
  [KeyRound,"Maintenance Support","A clear route for accommodation-related support."],
  [Users,"Study-Friendly","Spaces designed with student routines in mind."],
  [Clock3,"Flexible Living","Accommodation options for different lifestyles."],
  [Compass,"Islamabad Location","Conveniently positioned within Islamabad."]
];

const faqs = [
  "What types of hostel rooms are available?",
  "Do you offer private rooms?",
  "Do you offer shared rooms?",
  "Are flats available?",
  "Is Wi-Fi available?",
  "Is electricity backup available?",
  "Is parking available?",
  "Are meals available?",
  "Who can stay at the hostel?",
  "How can I book a room?",
  "What documents are required?",
  "What are the hostel rules?",
  "Can I schedule a visit?",
  "How can I check current availability?"
];

function App(){
  const [slide,setSlide]=useState(0);
  const [menu,setMenu]=useState(false);
  const [lightbox,setLightbox]=useState(null);
  const [filter,setFilter]=useState("All");
  const [faq,setFaq]=useState(null);
  const [form,setForm]=useState({name:"",phone:"",email:"",type:"Hostel",room:"",date:"",duration:"",persons:"",message:""});
  const [sent,setSent]=useState(false);
  const [submitting,setSubmitting]=useState(false);
  const [submitError,setSubmitError]=useState("");

  useEffect(()=>{
    const id=setInterval(()=>setSlide(s=>(s+1)%heroSlides.length),4000);
    return()=>clearInterval(id);
  },[]);

  const next=()=>setSlide(s=>(s+1)%heroSlides.length);
  const prev=()=>setSlide(s=>(s-1+heroSlides.length)%heroSlides.length);
  const all=[...rooms,...flats];
  const filtered=filter==="All"?all:all.filter(x=>x.type===filter);

  const submit=async e=>{
    e.preventDefault(); if(submitting)return;
    setSubmitting(true);setSubmitError("");setSent(false);
    try{await api('/inquiries','POST',form);setSent(true);setForm({name:"",phone:"",email:"",type:"Hostel",room:"",date:"",duration:"",persons:"",message:""});}
    catch(e){setSubmitError(e.message);}
    finally{setSubmitting(false);}
  };

  return <div className="app">
    <div className="progress"><span style={{width:`${((slide+1)/heroSlides.length)*100}%`}}/></div>

    <header className="navbar">
      <a className="brand" href="#home" onClick={()=>setMenu(false)}>
        <span className="brand-mark">VIP</span>
        <span><b>CHEEMA</b><small>BOYS HOSTELS & FLATS</small></span>
      </a>
      <nav className={menu?"nav-links open":"nav-links"}>
        {["Home","About","Hostels","Flats","Facilities","Gallery","Location","Contact"].map(x=>
          <a key={x} href={"#"+x.toLowerCase()} onClick={()=>setMenu(false)}>{x}</a>
        )}
        <a href="/admin">Admin Login</a>
        <a className="nav-cta" href="#booking">Book Now <ArrowUpRight size={16}/></a>
      </nav>
      <button className="menu-btn" onClick={()=>setMenu(!menu)} aria-label="Toggle menu">{menu?<X/>:<Menu/>}</button>
    </header>

    <main>
      <section id="home" className="hero">
        <AnimatePresence mode="wait">
          <motion.div key={slide} className="hero-bg" initial={{opacity:0,scale:1.04}} animate={{opacity:1,scale:1}} exit={{opacity:0}} transition={{duration:.8}} style={{backgroundImage:`url(${heroSlides[slide].image})`}}/>
        </AnimatePresence>
        <div className="hero-overlay"/>
        <div className="hero-grid"/>
        <div className="hero-content">
          <motion.div initial={{y:25,opacity:0}} animate={{y:0,opacity:1}} transition={{delay:.2}} className="eyebrow"><span/> {heroSlides[slide].eyebrow}</motion.div>
          <motion.h1 key={"h"+slide} initial={{y:30,opacity:0}} animate={{y:0,opacity:1}} transition={{delay:.15}}>{heroSlides[slide].title}</motion.h1>
          <motion.p key={"p"+slide} initial={{y:20,opacity:0}} animate={{y:0,opacity:1}} transition={{delay:.25}}>{heroSlides[slide].text}</motion.p>
          <div className="hero-actions">
            <a className="btn gold" href="#hostels">Explore Rooms <ArrowRight size={18}/></a>
            <a className="btn ghost" href="#flats">Explore Flats</a>
          </div>
          <div className="hero-trust"><span className="stars">★★★★★</span><span>Comfortable <i/> Secure <i/> Convenient</span></div>
        </div>
        <div className="slider-controls">
          <button onClick={prev} aria-label="Previous slide"><ChevronLeft/></button>
          <div className="dots">{heroSlides.map((_,i)=><button key={i} className={i===slide?"active":""} onClick={()=>setSlide(i)} aria-label={`Slide ${i+1}`}/>)}</div>
          <button onClick={next} aria-label="Next slide"><ChevronRight/></button>
        </div>
        <div className="scroll-cue">SCROLL <span/></div>
      </section>

      <section className="feature-strip">
        {[[ShieldCheck,"24/7 Security","Your safety is our priority."],[Wifi,"High-Speed Wi-Fi","Stay connected."],[BedDouble,"Furnished Rooms","Comfortable & practical."],[Zap,"Power Backup","Stay comfortable."],[Sparkles,"Clean Environment","Well maintained."],[Compass,"Prime Location","Convenient Islamabad access."]].map(([I,t,d])=>
          <div className="feature" key={t}><I size={21}/><div><b>{t}</b><small>{d}</small></div></div>
        )}
      </section>

      <section id="about" className="section about">
        <div className="about-photo reveal">
          <img src="https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1200&q=85" alt="Modern accommodation interior"/>
          <div className="photo-badge"><span>VIP</span><b>Live Better</b><small>Comfort • Security • Community</small></div>
        </div>
        <div className="about-copy">
          <div className="eyebrow dark"><span/> ABOUT VIP CHEEMA</div>
          <h2>Designed around the way <em>you live.</em></h2>
          <p>VIP Cheema Boys Hostels & Flats is focused on providing comfortable, secure and convenient accommodation for boys, students and working professionals in Islamabad.</p>
          <div className="checks">{["Boys hostels & shared rooms","Private room options","Flats for independent living","Study-friendly environment","Comfortable common spaces","Secure accommodation"].map(t=><span key={t}><Check size={16}/>{t}</span>)}</div>
          <a className="text-link" href="#hostels">Discover our accommodation <ArrowRight size={17}/></a>
        </div>
      </section>

      <section id="hostels" className="section dark-section">
        <div className="section-head light">
          <div><div className="eyebrow"><span/> ACCOMMODATION</div><h2>Boys <em>Hostels</em></h2></div>
          <p>Comfortable accommodation for students and professionals, with room types designed for different lifestyles.</p>
        </div>
        <div className="cards">{rooms.map(r=><AccommodationCard item={r} key={r.id}/>)}</div>
      </section>

      <section id="flats" className="section flats-section">
        <div className="section-head">
          <div><div className="eyebrow dark"><span/> INDEPENDENT LIVING</div><h2>Flats & <em>Apartments</em></h2></div>
          <p>More privacy. More space. Flexible living for residents who want an independent setup.</p>
        </div>
        <div className="cards">{flats.map(r=><AccommodationCard item={r} light key={r.id}/>)}</div>
      </section>

      <section className="choose-section">
        <div className="section-head light centered"><div><div className="eyebrow"><span/> FIND YOUR FIT</div><h2>Choose Your Way of <em>Living</em></h2></div></div>
        <div className="choice-grid">
          <Choice image={rooms[1].image} icon={Users} title="Hostel Living" items={["Students","Shared living","Social environment","University life"]} href="#hostels"/>
          <Choice image={flats[1].image} icon={Building2} title="Flat Living" items={["Privacy","Independent living","Professionals","More space"]} href="#flats"/>
        </div>
      </section>

      <section id="facilities" className="section facilities">
        <div className="section-head centered"><div><div className="eyebrow dark"><span/> EVERYDAY COMFORT</div><h2>Everything You Need For <em>Living Well</em></h2></div><p>Practical facilities to make your everyday routine simpler and more comfortable.</p></div>
        <div className="facility-grid">{facilities.map(([I,t,d])=><motion.div whileHover={{y:-6}} className="facility-card" key={t}><div className="icon-box"><I/></div><h3>{t}</h3><p>{d}</p></motion.div>)}</div>
      </section>

      <section className="why">
        <div className="why-image"><img src="https://images.unsplash.com/photo-1600566753086-00f18fb6b3ea?auto=format&fit=crop&w=1800&q=85" alt="Elegant room"/></div>
        <div className="why-copy"><div className="eyebrow"><span/> WHY VIP CHEEMA</div><h2>Simple things. <em>Done well.</em></h2>
          <div className="why-list">{[["Safe Living","A security-focused environment designed for residents."],["Comfortable Rooms","Practical and comfortable accommodation."],["Student Friendly","Suitable for university students and young professionals."],["Convenient Location","Easy access to important areas of Islamabad."],["Flexible Accommodation","Hostel rooms and flats for different lifestyles."],["Reliable Facilities","Essential services designed for convenient living."]].map(([t,d],i)=><div key={t}><span>0{i+1}</span><b>{t}</b><p>{d}</p></div>)}</div>
        </div>
      </section>

      <section id="gallery" className="section gallery-section">
        <div className="section-head"><div><div className="eyebrow dark"><span/> VISUAL TOUR</div><h2>Spaces Worth <em>Coming Home To</em></h2></div><p>Replace these demo images with your actual property photography whenever it is ready.</p></div>
        <div className="gallery">
          {[
            "https://images.unsplash.com/photo-1600607688969-a5bfcd646154?auto=format&fit=crop&w=1100&q=85",
            "https://images.unsplash.com/photo-1598928506311-c55ded91a20c?auto=format&fit=crop&w=900&q=85",
            "https://images.unsplash.com/photo-1600210491892-03d54c0aaf87?auto=format&fit=crop&w=900&q=85",
            "https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?auto=format&fit=crop&w=1100&q=85",
            "https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=900&q=85",
            "https://images.unsplash.com/photo-1554995207-c18c203602cb?auto=format&fit=crop&w=900&q=85"
          ].map((src,i)=><button className={"gallery-item gi"+i} key={src} onClick={()=>setLightbox(src)}><img src={src} alt={`VIP Cheema accommodation ${i+1}`}/><span>View <ArrowUpRight size={16}/></span></button>)}
        </div>
      </section>

      <section className="filter-section">
        <div className="section-head light"><div><div className="eyebrow"><span/> EXPLORE</div><h2>Find Your <em>Perfect Stay</em></h2></div><p>Filter accommodation options by type. Prices and availability can be connected to the future admin panel.</p></div>
        <div className="filters">{["All","Hostel","Flats"].map(x=><button className={filter===x?"selected":""} onClick={()=>setFilter(x)} key={x}>{x}</button>)}</div>
        <div className="mini-grid">{filtered.map(r=><AccommodationCard item={r} light key={r.id}/>)}</div>
      </section>

      <section id="booking" className="section booking">
        <div className="booking-intro"><div className="eyebrow dark"><span/> INQUIRY</div><h2>Let's find the <em>right stay.</em></h2><p>Tell us what you need. Our team will review your inquiry and contact you to confirm availability.</p>
          <div className="booking-points"><span><ShieldCheck/> Secure inquiry flow</span><span><MessageCircle/> WhatsApp-ready</span><span><Clock3/> Availability can be managed</span></div>
        </div>
        <form onSubmit={submit} className="booking-form">
          {submitError && <p role="alert" style={{color:"#b33127"}}>{submitError}</p>}
          {sent && <div className="success"><Check/> Your inquiry has been received. Our team will contact you; this is not a confirmed booking.</div>}
          <div className="form-row"><label>Full Name<input required value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="Your name"/></label><label>Phone Number<input required value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} placeholder="+92..."/></label></div>
          <div className="form-row"><label>Email<input type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})} placeholder="you@example.com"/></label><label>Accommodation Type<select value={form.type} onChange={e=>setForm({...form,type:e.target.value})}><option>Hostel</option><option>Flat</option></select></label></div>
          <div className="form-row"><label>Room / Flat Type<input value={form.room} onChange={e=>setForm({...form,room:e.target.value})} placeholder="e.g. Single Room"/></label><label>Preferred Move-in Date<input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label></div>
          <div className="form-row"><label>Expected Duration<input value={form.duration} onChange={e=>setForm({...form,duration:e.target.value})} placeholder="e.g. 6 months"/></label><label>Number of Persons<input type="number" min="1" value={form.persons} onChange={e=>setForm({...form,persons:e.target.value})} placeholder="1"/></label></div>
          <label>Message<textarea rows="4" value={form.message} onChange={e=>setForm({...form,message:e.target.value})} placeholder="Tell us anything important about your accommodation needs..."/></label>
          <button disabled={submitting} className="btn gold wide">{submitting?"Sending…":"Check Availability"} <ArrowRight size={18}/></button>
        </form>
      </section>

      <section className="testimonial">
        <div className="quote-mark">“</div><div className="stars">★★★★★</div>
        <blockquote>Clean rooms, comfortable environment and a convenient place to stay.</blockquote>
        <div className="placeholder">Resident Name Placeholder <span>•</span> Student / Professional</div>
        <div className="testimonial-dots"><i/><i className="active"/><i/></div>
      </section>

      <section className="faq section">
        <div className="section-head"><div><div className="eyebrow dark"><span/> QUESTIONS</div><h2>Frequently Asked <em>Questions</em></h2></div><p>Replace placeholder answers with verified property policies and current information.</p></div>
        <div className="faq-list">{faqs.map((q,i)=><div className={"faq-item "+(faq===i?"open":"")} key={q}><button onClick={()=>setFaq(faq===i?null:i)}><span>{String(i+1).padStart(2,"0")}</span>{q}<ChevronDown/></button><AnimatePresence>{faq===i&&<motion.div initial={{height:0,opacity:0}} animate={{height:"auto",opacity:1}} exit={{height:0,opacity:0}} className="faq-answer"><p>Property-specific information can be added here once the owner confirms the current policy, availability or requirements.</p></motion.div>}</AnimatePresence></div>)}</div>
      </section>

      <section id="location" className="location">
        <iframe
  title="Cheema Boys Hostel Location"
  src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2218.349439540703!2d73.15527750914691!3d33.6561835384319!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x38dfebc61a5368b9%3A0x781b6e7f9729d6bb!2sCheema%20boys%20hostel!5e1!3m2!1sen!2s!4v1790877646636!5m2!1sen!2s"
  width="100%"
  height="450"
  style={{ border: 0 }}
  allowFullScreen
  loading="lazy"
  referrerPolicy="strict-origin-when-cross-origin"
/>
        <div className="location-copy"><div className="eyebrow dark"><span/> LOCATION</div><h2>Find us in <em>Islamabad.</em></h2><p>Exact address, nearby landmarks, universities and directions can be configured once the property details are confirmed.</p>
          <div className="address"><MapPin/><div><small>LOCATION</small><b>{CONFIG.address}</b></div></div>
          <a className="btn dark-btn" href={CONFIG.mapsUrl}>Get Directions <ArrowUpRight size={17}/></a>
        </div>
      </section>
    </main>

    <footer id="contact">
      <div className="footer-main">
        <div className="footer-brand"><div className="brand-mark">VIP</div><h3>CHEEMA</h3><p>BOYS HOSTELS & FLATS</p><small>Comfort • Security • Community</small></div>
        <div><h4>Explore</h4><a href="#home">Home</a><a href="#about">About</a><a href="#hostels">Hostels</a><a href="#flats">Flats</a></div>
        <div><h4>Services</h4><a href="#facilities">Facilities</a><a href="#gallery">Gallery</a><a href="#booking">Booking</a><a href="#location">Location</a></div>
        <div><h4>Contact</h4><a href={`tel:${CONFIG.phone}`}><Phone/> {CONFIG.phone}</a><a href={`https://wa.me/${CONFIG.whatsapp}`}><MessageCircle/> WhatsApp</a><a href={`mailto:${CONFIG.email}`}><Mail/> {CONFIG.email}</a><a href="#location"><MapPin/> Islamabad</a></div>
      </div>
      <div className="footer-bottom"><span>© 2026 VIP Cheema Boys Hostels & Flats. All rights reserved.</span><span>Premium accommodation in Islamabad</span></div>
    </footer>

    <a className="whatsapp" href={`https://wa.me/${CONFIG.whatsapp}?text=${encodeURIComponent("Hello VIP Cheema Boys Hostels & Flats, I would like to inquire about accommodation.")}`} aria-label="WhatsApp"><MessageCircle/></a>
    <a className="top" href="#home" aria-label="Back to top"><ArrowUpRight/></a>

    <AnimatePresence>{lightbox&&<motion.div className="lightbox" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} onClick={()=>setLightbox(null)}><button onClick={()=>setLightbox(null)}><X/></button><img src={lightbox} onClick={e=>e.stopPropagation()} alt="Gallery enlarged"/></motion.div>}</AnimatePresence>
  </div>
}

function AccommodationCard({item,light=false}){
  return <motion.article className={"accom-card "+(light?"light-card":"")} whileHover={{y:-8}}>
    <div className="card-image"><img src={item.image} alt={item.name}/><span className="tag">{item.type}</span><button aria-label={`View ${item.name}`}><ArrowUpRight/></button></div>
    <div className="card-body"><div><small className="gold-label">{item.type.toUpperCase()}</small><h3>{item.name}</h3></div><p>{item.desc}</p><div className="card-features">{item.features.slice(0,4).map(x=><span key={x}><Check size={13}/>{x}</span>)}</div><div className="card-foot"><b>Contact for Pricing</b><a href="#booking">Book Now <ArrowRight size={15}/></a></div></div>
  </motion.article>
}
function Choice({image,icon:Icon,title,items,href}){
  return <motion.a whileHover={{y:-7}} className="choice" href={href}><img src={image} alt={title}/><div className="choice-overlay"/><div className="choice-content"><Icon/><h3>{title}</h3><div>{items.map(x=><span key={x}>{x}</span>)}</div><b>Explore <ArrowRight size={15}/></b></div></motion.a>
}

createRoot(document.getElementById("root")).render(<BrowserRouter>{window.location.pathname.startsWith("/admin")?<Admin/>:<App/>}</BrowserRouter>);
