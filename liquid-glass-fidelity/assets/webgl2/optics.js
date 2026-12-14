/* One surface model. All lengths are in units of the shorter side.
   The vertex program has NO access to the wallpaper sampler.
   The fragment program cannot change the transmitted coordinates. */
(() => {
  "use strict";
  // Chosen material and studio model, not inferred Apple parameters.
  // The two finishes differ in scattering, never in their ray equations.
  const material = Object.freeze({
    ior: 1.5, thickness: 0.40, sag: 0.125,
    lightAngle: 235,
    regular: Object.freeze({roughness: 0.09, extinction: 0.38}),
    clear:   Object.freeze({roughness: 0.012, extinction: 0.045})
  });

  // Separate radiometry pass. One average and one band energy for the entire
  // object. The sheet supplies only the domain mask. No ray, touch or output frame.
  const meterVertex = `#version 300 es
    void main(){
      vec2 corner=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      gl_Position=vec4(corner*2.-1.,0.,1.);
    }`;
  const meterFragment = `#version 300 es
    precision highp float;
    uniform sampler2D wallpaper;
    uniform mat3 boxToUV;
    uniform highp sampler2D aperture;
    uniform vec2 capsuleSize;
    uniform float span;
    uniform vec4 imageSpan;
    out vec4 reading;
    void main(){
      // Integrate the oriented footprint on a uniform lattice. Compare each
      // cell with a coarser octave to distinguish detail from a smooth field.
      const int cells=16;
      float count=0.;
      float texelSpan=span;
      if(any(notEqual(imageSpan,vec4(0.)))) {
        vec2 size=vec2(textureSize(wallpaper,0));
        texelSpan=max(length(imageSpan.xy*size),length(imageSpan.zw*size));
      }
      float lod=max(0.,log2(texelSpan/float(cells)));
      vec3 mean=vec3(0.);
      float energy=0.;
      for(int j=0;j<cells;j++) for(int i=0;i<cells;i++){
        vec2 p=(vec2(i,j)+.5)/float(cells)-.5;
        float weight;
        if(capsuleSize.x>0.) {
          // Use the actual aperture, not either interpolation anchor.
          vec2 d=max(abs(p*capsuleSize)-.5*(capsuleSize-1.),0.);
          weight=dot(d,d)<.25 ? 1. : 0.;
        } else {
          // Exclude empty corners and internal holes from the integral.
          ivec2 size=textureSize(aperture,0);
          ivec2 node=ivec2(1.5+(p+.5)*vec2(size-3));
          weight=texelFetch(aperture,node,0).x>0. ? 1. : 0.;
        }
        count+=weight;
        vec2 uv=(boxToUV*vec3(p,1.)).xy;
        vec3 local=textureLod(wallpaper,uv,lod).rgb;
        vec3 surround=textureLod(wallpaper,uv,lod+1.).rgb;
        vec3 detail=local-surround;
        mean+=weight*local;
        energy+=weight*dot(detail,detail)/3.;
      }
      count=max(1.,count);
      reading=vec4(mean/count,sqrt(energy/count));
    }`;

  const vertexSource = `#version 300 es
    precision highp float;
    layout(location=0) in vec2 parameter;
    uniform vec4 shape, viewport, contact;
    // Map the tight visible bounding box back into the SVG distance field.
    uniform vec4 fieldFromBox;
    uniform mat2 turn;
    uniform mat3 sceneFromStage;
    uniform vec2 sceneSize, light;
    uniform float radius, pressure, strength, ior, thickness, sag;
    uniform highp sampler2D sheet, nextSheet;
    uniform vec3 capsule;
    // A custom outline contains only geometric signed distances. It has
    // no directions, source colours, normals, heights or optical data.
    uniform highp sampler2D contour;
    uniform bool custom;
    uniform float fieldScale;
    out vec2 transmittedUV, mirrorUV, returnUV, offset, touch;
    out vec3 surfaceNormal;
    out float depth, pathLength, backReflectance, visibleLight;

    float distanceInside(vec2 q, vec2 extent) {
      if (!custom) {
        vec2 k = abs(q) - extent*.5 + radius;
        return radius - length(max(k,0.)) - min(max(k.x,k.y),0.);
      }
      vec2 uv = fieldFromBox.xy + q*fieldFromBox.zw;
      // R32F is not linearly filterable on every WebGL 2 implementation.
      ivec2 last = textureSize(contour,0)-1;
      vec2 cell = clamp(uv*vec2(last+1)-.5,vec2(0.),vec2(last));
      ivec2 a = ivec2(cell), b = min(a+1,last);
      vec2 f = fract(cell);
      return fieldScale * mix(mix(texelFetch(contour,a,0).r,texelFetch(contour,ivec2(b.x,a.y),0).r,f.x),
                 mix(texelFetch(contour,ivec2(a.x,b.y),0).r,texelFetch(contour,b,0).r,f.x),f.y);
    }

    // The sheet covers the whole visible bounding box with one ghost
    // node on each side. Interpolate the potential and its differential.
    vec3 fieldAt(highp sampler2D source,vec2 uv) {
      ivec2 last=textureSize(source,0)-1;
      vec2 node=clamp(1.+uv*vec2(last-2),vec2(0.),vec2(last));
      ivec2 a=ivec2(node), b=min(a+1,last);
      vec2 f=fract(node);
      return mix(mix(texelFetch(source,a,0).rgb,texelFetch(source,ivec2(b.x,a.y),0).rgb,f.x),
                 mix(texelFetch(source,ivec2(a.x,b.y),0).rgb,texelFetch(source,b,0).rgb,f.x),f.y);
    }

    vec3 membrane(vec2 q,vec2 extent) {
      if(capsule.x==0.) return fieldAt(sheet,.5+q/extent);
      // Match points along the center segment. On each end cap the
      // coordinate follows the cap's center by translation, so equal
      // signed distances stay aligned all the way to the silhouette.
      bool vertical=extent.y>extent.x;
      vec2 p=vertical?q.yx:q;
      float axis=max(extent.x,extent.y);
      float t=clamp(p.x/max(axis-1.,1e-6),-.5,.5);
      vec2 u=.5+(p.x+t*(capsule.xy-axis))/capsule.xy;
      vec3 field=fieldAt(sheet,vec2(u.x,.5+p.y));
      if(capsule.z>0.) field=mix(field,fieldAt(nextSheet,vec2(u.y,.5+p.y)),capsule.z);
      return vertical?field.xzy:field;
    }

    void main() {
      float span = min(shape.z,shape.w);
      vec2 extent = shape.zw/span;
      vec2 q = (parameter-.5)*(extent + 1.);
      vec2 stagePoint = shape.xy + .5*shape.zw + turn*q*span;
      depth = distanceInside(q,extent);

      // u solves one Poisson problem over the complete outline. On a disk
      // of unit diameter z = 2 sqrt(u) is the ellipsoidal cap, z^2 the
      // displacement of a uniformly loaded elastic sheet. A full press
      // loads the whole reference disk. The same potential drives both
      // modes for every outline, without a separate shoulder or centre.
      vec3 field = membrane(q,extent);
      vec2 center = shape.xy+.5*shape.zw;
      vec2 lever = transpose(turn)*(contact.xy-center)/span;
      float arm = .5*length(extent);
      vec2 tilt = sag*contact.w*lever/(arm*max(arm,length(lever)));
      float z = 2.*sqrt(max(field.x,0.));
      // The free cap and its supporting film share the load. Their
      // compliances add. With a = sag/thickness the normalized rise is
      // z/(a+(1-a)z). Its aperture response stays continuous, including
      // the reference disk apex (z=1) and the flat sheet limit.
      float a = sag/thickness;
      float denom = max(a + (1.-a)*z,1e-6);
      float rise = sag*z/denom;
      float derivative = sag*a/(denom*denom);
      // A uniform load displaces both faces equally. Represent the
      // observable front half of that compression on the fixed substrate.
      float load = sqrt(1.+pressure);
      float compression = pressure*sag;
      float base = max(thickness-sag,arm*length(tilt));
      float height = base - dot(q,tilt) + load*rise - compression*z*z*.5;
      // Multiply (-grad h,1) by z to remove the singularity at u=0.
      vec2 slope = z*tilt - 2.*(load*derivative-compression*z)*field.yz;
      vec3 n = normalize(vec3(turn*slope,max(z,1e-6)));
      surfaceNormal = n;
      touch = (stagePoint-contact.xy)/(.5*span);

      // Trace through the top surface to the plane of the lower interface.
      vec3 eye = vec3(0.,0.,-1.);
      vec3 ray = ior==1. ? eye : refract(eye,n,1./ior);
      pathLength = max(height,0.) / -ray.z;
      float lift = sag*(.5 + pressure);
      // Project the silhouette towards the key light. A finite emitter
      // casts a soft shadow inside the raised boundary, including holes.
      vec2 projected = q + transpose(turn)*light*lift;
      visibleLight = smoothstep(-max(lift,1e-6),max(lift,1e-6),distanceInside(projected,extent));
      // Snell at the back surface. Use a stereographic image plane:
      // radius = 2 lift tan(theta / 2). This preserves angles on the exit
      // hemisphere, has unit paraxial scale and stays finite at grazing.
      // Outside the escaping cone no direct light reaches the observer.
      vec2 lateral = ior*ray.xy;
      float sin2 = dot(lateral,lateral);
      float exitCos = sqrt(max(0.,1.-sin2));
      float insideCos = -ray.z;
      float rs = (ior*insideCos-exitCos)/(ior*insideCos+exitCos);
      float rp = (insideCos-ior*exitCos)/(insideCos+ior*exitCos);
      backReflectance = sin2>=1. ? 1. : clamp(.5*(rs*rs+rp*rp),0.,1.);
      // The aperture radius (half the short side) is the focal scale
      // at rest. Rising curvature shortens it by the inflation factor.
      // Mechanical lift controls the cast shadow independently.
      float focalRadius = .5 / load;
      vec2 exitSlope = 2.*lateral/(max(1.,length(lateral))+exitCos);
      offset = strength * (pathLength * ray.xy + focalRadius * exitSlope);
      transmittedUV = (sceneFromStage * vec3(stagePoint+span*offset,1.)).xy / sceneSize;
      // Follow the first internal round trip in the tangent slab. The
      // planar continuation travels through the thickness two more times.
      // The reflected branch is distinct from the directly imaged object.
      vec2 bounce = stagePoint + strength*span*(pathLength*ray.xy*3. + focalRadius*exitSlope);
      returnUV = (sceneFromStage*vec3(bounce,1.)).xy/sceneSize;
      // The lower hemisphere of the lighting environment is the actual
      // support. Its reflected direction uses the same finite projection.
      vec3 reflected = reflect(vec3(0.,0.,-1.),n);
      vec2 reflection = 2.*reflected.xy/(1.+abs(reflected.z));
      vec2 ground = stagePoint + span*(height+focalRadius)*reflection;
      mirrorUV = (sceneFromStage*vec3(ground,1.)).xy/sceneSize;
      vec2 clip = (stagePoint-viewport.xy)/viewport.zw*2.-1.;
      gl_Position = vec4(clip.x,-clip.y,0.,1.);
    }`;

  const fragmentSource = `#version 300 es
    precision highp float;
    uniform sampler2D wallpaper;
    uniform vec4 contact, pigment;
    uniform sampler2D meter;
    uniform bool adaptive;
    uniform vec2 light;
    uniform float pressure, ior, roughness, extinction, sag, expansion, thickness;
    uniform mat3 sceneFromStage;
    uniform vec2 sceneSize;
    uniform vec4 shape;
    uniform bool opaque, highContrast;
    uniform int diagnostic;
    in vec2 transmittedUV, mirrorUV, returnUV, offset, touch;
    in vec3 surfaceNormal;
    in float depth, pathLength, backReflectance, visibleLight;
    out vec4 result;

    vec3 encode(vec3 c) {
      c = clamp(c,0.,1.);
      return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
    }

    // Integrate a single projected footprint. The local ray Jacobian J and
    // the coating (isotropic in STAGE space) have independent covariances.
    // Transform both to texels before adding, including shear and rotation.
    vec3 scatter(float diameter,mat2 jacobian) {
      const int pairs = 4;
      // sceneFromStage uses natural image units. Its two output axes may
      // have different texel scales after density correction and rounding.
      vec2 scale=vec2(textureSize(wallpaper,0))/sceneSize;
      mat2 coat=diameter*mat2(scale*sceneFromStage[0].xy,scale*sceneFromStage[1].xy);
      mat2 covariance = jacobian*transpose(jacobian)+coat*transpose(coat);
      float tr = covariance[0].x+covariance[1].y;
      float root = sqrt(max(determinant(covariance),0.));
      float eigen = .5*tr + length(vec2(.5*(covariance[0].x-covariance[1].y),covariance[0].y));
      float major = sqrt(max(eigen,0.));
      if(major<=1.) return textureLod(wallpaper,transmittedUV,0.).rgb;
      float minor = root/major;
      vec2 invSize = 1./vec2(textureSize(wallpaper,0));
      // When there is room for two separate minor-axis footprints along the
      // major axis, use equal-area strips instead of projecting a sparse
      // circle onto a line. Blend continuously as the axes become equal.
      float stripWeight = smoothstep(1.,2.,major/max(1.,minor));
      vec3 radial = vec3(0.), strips = vec3(0.);
      if(stripWeight<1.) {
        float lod = log2(max(1.,max(.5*minor,major/float(2*pairs))));
        vec3 center = textureLod(wallpaper,transmittedUV,lod).rgb;
        mat2 ellipse = (covariance+mat2(root))/sqrt(tr+2.*root);
        vec3 ring = vec3(0.);
        for(int i=0;i<pairs;i++){
          float angle = 3.14159265359*float(i)/float(pairs);
          vec2 delta = .5*invSize*(ellipse*vec2(cos(angle),sin(angle)));
          ring += textureLod(wallpaper,transmittedUV+delta,lod).rgb
                + textureLod(wallpaper,transmittedUV-delta,lod).rgb;
        }
        radial=mix(center,ring/float(2*pairs),.75*smoothstep(1.,2.,major));
      }
      if(stripWeight>0.) {
        // Choose the better-conditioned of two equivalent eigenvectors.
        // The isotropic case never needs an eigenvector; its sign is
        // irrelevant because each midpoint has an equally weighted partner.
        vec2 a = vec2(eigen-covariance[1].y,covariance[0].y);
        vec2 b = vec2(covariance[0].y,eigen-covariance[0].x);
        vec2 axis = normalize(dot(a,a)>dot(b,b)?a:b);
        float stepSize = major/float(2*pairs);
        float lod = log2(max(1.,max(minor,stepSize)));
        for(int i=0;i<pairs;i++) {
          vec2 delta = axis*invSize*(stepSize*(float(i)+.5));
          strips += textureLod(wallpaper,transmittedUV+delta,lod).rgb
                  + textureLod(wallpaper,transmittedUV-delta,lod).rgb;
        }
        strips /= float(2*pairs);
      }
      return mix(radial,strips,stripWeight);
    }

    void main() {
      // Compute derivatives before the coverage and diagnostic branches.
      vec2 texel = transmittedUV*vec2(textureSize(wallpaper,0));
      mat2 jacobian = mat2(dFdx(texel),dFdy(texel));
      vec3 ground = texture(wallpaper,mirrorUV).rgb;
      vec3 returned = texture(wallpaper,returnUV).rgb;
      float aa = max(.5*fwidth(depth),1e-6);
      float cover = smoothstep(-aa,aa,depth);
      vec3 n = normalize(surfaceNormal);
      if (diagnostic==3) {
        // Inspection only. Encode length/(1+length) in two bytes. Coverage
        // is binary to keep partially covered edges out of the measurement.
        // A zero blue byte denotes no escaping direct ray. The limit
        // direction used for display at total reflection is not a sample.
        float m = length(offset);
        float code = min(65534.,floor(65535.*(m/(1.+m))+.5));
        result = vec4(floor(code/256.),mod(code,256.),
                      backReflectance<1.?255.:0.,cover>=1.?255.:0.)/255.;
        return;
      }
      if (diagnostic!=0) {
        // Direct views of the same interpolants used by the material.
        vec3 normalRGB = .5+.5*n;
        vec3 rayRGB = vec3(.5+offset,length(offset));
        result = vec4(diagnostic==1 ? normalRGB : rayRGB,cover);
        return;
      }

      // All points of this object share this reading. Only the radiance
      // and the shadow respond to it. The ray and its footprint do not.
      vec4 reading = texelFetch(meter,ivec2(0),0);
      // Normalise the band energy against photographic middle grey in
      // linear light. This is independent of shape and of the roughness dial.
      const float middleGrey = .18;
      float activity = adaptive ? reading.a/(reading.a+middleGrey) : 0.;
      float ratio = (ior-1.)/(ior+1.);
      float f0 = ratio*ratio;
      float spread = max(1e-6,sag*(.5+pressure));
      float lightFacing = dot(n.xy,light);
      float distance = max(-depth,0.)/spread;
      // The two surfaces obscure part of the area light. Additional
      // separation comes from the diffuse component on detailed backgrounds.
      // A scattering film redirects energy into the shadow as well.
      // Take the lost share of the direct light from both interfaces.
      float occlusion = 1.-(1.-f0)/(1.+f0)*exp(-extinction*thickness*pressure);
      // Circular area light. The fraction occluded by a straight edge is
      // a disk segment and vanishes beyond one projected emitter radius.
      float u = min(1.,distance);
      float blocked = (acos(u) - u*sqrt(max(0.,1.-u*u)))/3.14159265359;
      // Outside the aperture there is no glass normal. Use the
      // fraction of the overhead disk blocked by the silhouette.
      // Reusing the membrane's ghost nodes here caused stair steps.
      float shade = occlusion*(1.+activity)*blocked;
      if (cover<=0.) { result=vec4(0.,0.,0.,shade); return; }

      // The same coating covers the whole surface. Growth adds a diffuse
      // layer. Under tensile stretch area scales by E^2, relief by 1/E^2,
      // and its lateral period by E, so the slope scales by 1/E^3.
      float stretch = mix(1.,expansion,pressure);
      float layers = adaptive ? mix(expansion,1.,pressure) : 1.;
      float density = 1./(stretch*stretch);
      float opticalDepth = extinction*pathLength*layers*density;
      // Roughness describes the transmitted angular spread of the
      // coating. It is already measured after refraction. Independent
      // layers add in variance, separate from image minification.
      float scatterSlope = roughness*density/stretch*sqrt(layers);
      float footprint = scatterSlope*pathLength*min(shape.z,shape.w)*n.z;
      vec3 through = scatter(footprint,jacobian);

      // One exposure for the whole sheet. A bounded gain around middle
      // grey preserves a nonzero slope at both ends of the tonal range.
      // In particular a dark ramp must not be multiplied by itself.
      vec3 ambient = adaptive ? reading.rgb : vec3(0.);
      float y = dot(ambient,vec3(.2126,.7152,.0722));
      float lightShare = y*y/(y*y+middleGrey*middleGrey);
      // A volume coating and independent clear paths compete for flux.
      // Exposure is applied only to the diffusely scattered contribution.
      float ev = adaptive ? lightShare*(1.-pressure) : 0.;
      float gain = exp2(ev);
      // Use a single luminance gain, retaining the RGB ratios of the
      // transmitted light. Per-channel compression would bleach primaries.
      float luminance = dot(through,vec3(.2126,.7152,.0722));
      vec3 exposed = through*gain/(1.+(gain-1.)*luminance);
      vec3 diffuse = mix(through,exposed,density*density);
      // Only the escape cone exchanges light with the outside.
      // Its cosine-weighted hemispherical fraction is sin^2(critical).
      float escape = (1.-f0)/(ior*ior);
      // Light traversing a flat support can fill the occluded
      // solid angle. Lifting it under load removes that contribution.
      float blockedPower = mix(occlusion,1.,pressure);
      diffuse *= 1.-escape*blockedPower*(1.-visibleLight);
      diffuse *= mix(vec3(1.),pigment.rgb,pigment.a);

      // Unpolarised dielectric reflectance, using the actual deformed normal.
      float cosine = clamp(n.z,0.,1.);
      float transmitted = sqrt(max(0.,1.-(1.-cosine*cosine)/(ior*ior)));
      float rs = (cosine-ior*transmitted)/max(cosine+ior*transmitted,1e-6);
      float rp = (ior*cosine-transmitted)/max(ior*cosine+transmitted,1e-6);
      float fresnel = ior==1. ? 0. : clamp(.5*(rs*rs+rp*rp),0.,1.);
      vec3 reflected = reflect(vec3(0.,0.,-1.),n);
      // Extended key and fill sources. Projected solid angle depends on
      // the entire surface orientation. Adapt their radiance to the room.
      float up = max(reflected.z,0.);
      float alignment = dot(reflected.xy,light);
      float key = max(alignment,0.);
      float fill = max(-alignment,0.);
      float source = adaptive ? y/middleGrey : 1.;
      // The projected angular lobe z (x^2 + y^2) integrates to
      // one quarter of the upper hemisphere. No studio light below it.
      // The interactive light takes over from the overhead source.
      // Crossfade their contributions with one weight for the full sheet.
      float engagement = contact.w*contact.z;
      float illumination = (1.-engagement)*4.*up*source*(key*key + .5*fill*fill);
      // The lower hemisphere reflects the actual backdrop. The diffuse
      // upper hemisphere uses a single light reading for the object.
      // Colour the diffuse sky by the average illuminant. A chromatic
      // environment returns its own hue instead of a uniform white glint.
      float peak = max(ambient.r,max(ambient.g,ambient.b));
      float floorValue = min(ambient.r,min(ambient.g,ambient.b));
      float saturation = (peak-floorValue)/max(peak,middleGrey);
      vec3 sky = adaptive ? mix(ambient,vec3(lightShare+middleGrey),1.-saturation)*density : vec3(0.);
      vec3 environment = mix(sky,ground,max(-reflected.z,0.)) + vec3(illumination);
      // The diffuse coating is behind the front surface. Finish the
      // transmitted branch before adding reflections or the contact light.
      vec3 display = encode(diffuse);
      float haze = 1.-exp(-2.*opticalDepth);
      float coverage = adaptive ? haze*density : 0.;
      // A neutral wash normally attenuates the colour difference channels
      // by the same factor as luma. Restore their contribution for vibrancy.
      float luma = dot(display,vec3(.2126,.7152,.0722));
      vec3 chroma = display-vec3(luma);
      float wash = mix(lightShare,1.,activity*lightShare);
      // Light that has crossed the coating retains a fraction of its
      // chroma. The scattered contribution takes a round trip through the film.
      // Restore contrast lost in the tint around the one metered surround.
      // The signed contrast is bounded by one and does not lift a black
      // input. The same transfer is applied to the complete surface.
      float surround = dot(encode(ambient),vec3(.2126,.7152,.0722));
      // Normalizing with the farther endpoint bounds the signed
      // term by unity. Its derivative is at least -1, so combining
      // it with the direct unscattered term cannot invert a ramp.
      float range = max(surround,1.-surround);
      float contrast = luma*(1.-luma)*(luma-surround)/range;
      // Chromatic contrast travels through the expanded film as well.
      vec3 veil = vec3(wash)+(chroma+contrast)*exp(-2.*opticalDepth);
      display = clamp(mix(display,veil,coverage),0.,1.);
      // Sum the geometric series of reflections between two interfaces.
      // A returned image crosses the exit interface too. A total internal
      // reflection cannot contribute a spurious bright copy of the scene.
      // The stretched coating suppresses unpolarised veiling
      // glare. Remove only the normal-incidence floor of the
      // two interfaces, and preserve the unit grazing limit.
      float baseline = f0*(1.-density*density);
      float front = clamp((fresnel-baseline)/(1.-baseline),0.,1.);
      float back = clamp((backReflectance-baseline)/(1.-baseline),0.,1.);
      float transmittedPower = (1.-front)*(1.-back);
      float loopGain = front*back;
      float transmission = transmittedPower/max(1.-loopGain,1e-6);
      vec3 body = mix(display/12.92,pow((display+.055)/1.055,vec3(2.4)),
                      step(vec3(.04045),display));
      // The uncoated fraction still experiences bulk absorption.
      body *= exp(-extinction*pathLength*(1.-density));
      // Only first-surface reflection sees the direct studio light.
      // The rear share traverses the medium twice and receives
      // hemispherical ambient light. R_front + R_rear + T = 1.
      float rear = max(0.,1.-transmission-front);
      // A finite lateral strip also lights the sections of the body
      // exposed to it. Project each side onto its facing emitter.
      float sideKey = max(lightFacing,0.);
      float sideFill = max(-lightFacing,0.);
      // Reflection about the normal doubles the incident angle.
      // Project the reflected emitter onto its two opposing softboxes.
      float lateral = max(0.,2.*lightFacing*lightFacing-dot(n.xy,n.xy));
      float side = source*lateral*(sideKey+.5*sideFill);
      // The indirect term crosses the two interfaces and the film.
      vec3 indirect = (sky+vec3(side))*exp(-2.*opticalDepth);
      environment += vec3(side)*max(-reflected.z,0.);
      vec3 color = body*transmittedPower + returned*(transmission-transmittedPower)
                 + environment*front + indirect*rear;
      // Unit incident irradiance one short radius above the object.
      // A front reflection adds radiance. It never passes through the coat.
      float lamp = inversesqrt(1.+dot(touch,touch));
      color += engagement*lamp*lamp*lamp*fresnel;
      display = encode(color);
      if (opaque) display=encode(mix(vec3(.78),pigment.rgb,pigment.a));
      if (highContrast) display*=mix(.40,1.,smoothstep(0.,4.*aa,depth));
      float alpha = cover+(1.-cover)*shade;
      result = vec4(display*cover/alpha,alpha);
    }`;

  window.GlassOptics = Object.freeze({material,vertexSource,fragmentSource,meterVertex,meterFragment});
})();
