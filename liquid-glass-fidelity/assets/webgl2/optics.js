/* Shared Web material. Optical programs and contour mesh are the same in the gallery and standalone scenes. */
(() => {
  "use strict";
  // All faces use this rounded height profile. The mesh carries the outgoing,
  // returned and grazing rays. The rasterizer interpolates their sample
  // coordinates along the straight edges and their tangent corner arcs.
  const vertexSource = `#version 300 es
    precision highp float;
    layout(location=0) in vec2 edge;
    layout(location=1) in vec2 normal;
    layout(location=2) in float ring;
    uniform vec4 shape, viewport;
    uniform vec2 sceneSize;
    uniform mat3 sceneFromStage;
    uniform sampler2D field;
    uniform float radius, pressure, lens, angle, regularFinish, shadowReach;
    out vec2 transmittedUV, returnedUV, grazingUV, sceneUV, spectralSpread;
    out float depth, facing, counterFacing, surfaceSlope, flatShare, outerDepth;
    flat out vec4 illumination;
    flat out vec4 medium;
    flat out float exposedLight, returnLoss;

    float chroma(vec3 c) {
      return max(max(c.r,c.g),c.b) - min(min(c.r,c.g),c.b);
    }

    void main() {
      vec2 halfSize = shape.zw * .5;
      float halfSpan = min(halfSize.x, halfSize.y);
      float span = 2. * halfSpan;
      float bevel = 27. * span / (span + 265.);
      float r = clamp(radius, 0., halfSpan);
      vec2 light = vec2(cos(angle), sin(angle));
      vec2 counterLight = mat2(-.906,.423,-.423,-.906)*light;
      facing = dot(normal,light);
      counterFacing = dot(normal,counterLight);
      outerDepth = 4. + (shadowReach/bevel)*max(-facing,0.);
      float inset = clamp(ring*bevel,-outerDepth*bevel,halfSpan);
      vec2 core = max(halfSize - max(r, inset), vec2(0.));
      vec2 point = shape.xy + halfSize + edge * core + normal * max(r - inset,0.);
      vec2 centerUV = (sceneFromStage * vec3(shape.xy + halfSize,1.)).xy / sceneSize;
      float density = max(length(sceneFromStage[0].xy),length(sceneFromStage[1].xy));
      illumination = textureLod(field,centerUV,log2(density*max(4.,.82*max(shape.z,shape.w))));
      float diffuseField = smoothstep(.11,.38,chroma(illumination.rgb))
        * smoothstep(.075,.20,illumination.a);
      float neutralRoom = 1. - smoothstep(.024,.117,chroma(illumination.rgb));
      const vec3 luma = vec3(.2126,.7152,.0722);
      mat2 camera = mat2(sceneFromStage);
      float diffuseReturn = neutralRoom * regularFinish * (1.-pressure);
      vec2 illuminationGradient = vec2(0.);
      float underexposure = 0.;
      float litRim = 0.;
      exposedLight = 0.;
      // Estimate incident contrast over the face before tracing its rays.
      // Dense color and moderate photographic contrast retain the longer path.
      if (diffuseReturn > .004) {
        float achromatic = smoothstep(.94,.999,neutralRoom);
        float footprint = mix(.92,1.035,achromatic);
        vec2 xFootprint = camera * vec2(footprint*halfSize.x,0.) / sceneSize;
        vec2 yFootprint = camera * vec2(0.,footprint*halfSize.y) / sceneSize;
        float footprintLod = log2(density*max(2.,.031*span));
        float left = dot(textureLod(field,centerUV-xFootprint,footprintLod).rgb,luma);
        float right = dot(textureLod(field,centerUV+xFootprint,footprintLod).rgb,luma);
        float top = dot(textureLod(field,centerUV-yFootprint,footprintLod).rgb,luma);
        float bottom = dot(textureLod(field,centerUV+yFootprint,footprintLod).rgb,luma);
        float unlit = min(min(left,right),min(top,bottom));
        float lit = max(max(left,right),max(top,bottom));
        float incidentRange = lit-unlit;
        diffuseReturn *= smoothstep(.52,.72,incidentRange);
        float litFraction = clamp((dot(illumination.rgb,luma)-unlit)/max(incidentRange,.01),0.,1.);
        underexposure = achromatic * (1.-smoothstep(.138,.179,litFraction));
        litRim = achromatic * diffuseReturn * smoothstep(.693,.766,litFraction);
        exposedLight = achromatic * diffuseReturn * smoothstep(.754,.789,litFraction);
        vec2 gradient = vec2(left-right,top-bottom);
        illuminationGradient = gradient/max(length(gradient),.01);
      } else {
        diffuseReturn = 0.;
      }
      medium = vec4(diffuseField,.152*span/bevel,neutralRoom,diffuseReturn);
      depth = inset / bevel;

      float t = max(depth,0.);
      // Taper the field before the inset curves join at the medial axis.
      // Smooth tangent normals keep corner and straight-edge paths connected.
      float curvature = 1. - smoothstep(.67,1.,inset/max(r,.25));
      float axial = 1. - smoothstep(.60,1.,inset/halfSpan);
      float isCorner = min(abs(normal.x),abs(normal.y));
      float join = mix(axial, min(axial,curvature),smoothstep(0.,.18,isCorner));
      float falloff = exp(-.42*t*t)*join;
      surfaceSlope = falloff;
      vec2 ray = (camera * normal) * bevel * lens / sceneSize;
      sceneUV = (sceneFromStage * vec3(point,1.)).xy / sceneSize;
      float forward = (2.50 + 1.03*pressure)*surfaceSlope;
      // Flat and curved flanks contribute to one continuous transmitted
      // path. The flat flank carries a longer return at a grazing angle.
      vec2 tangent = abs(normal.yx);
      float flank = dot(halfSize-r,tangent);
      float shoulder = 1. - .74*exp(-8.2*t);
      float curvedPath = forward - mix(5.6,4.93,pressure)*surfaceSlope*surfaceSlope*shoulder;
      // Rounded ends spread a band passing through them near grazing incidence.
      float curvedEnd = 1.-smoothstep(.03,.40,flank/halfSpan);
      curvedPath -= 4.0*pressure*curvedEnd*exp(-1.8*t)*join;
      float flatPath = -12.55*exp(-.89*t)*join;
      flatShare = flank/(flank+.36*halfSpan)*(1.-pressure);
      float roughness = 1. - .62*diffuseField*(1.-pressure);
      float transmitted = mix(curvedPath,flatPath,flatShare)*roughness;
      // In a neutral diffuse field the through path is concentrated nearer
      // the face normal. The grazing return still resolves the thin contour.
      float diffusePath = mix(-.21,-1.8,smoothstep(.035,.63,isCorner))*surfaceSlope;
      float tangentScatter = 2.42*exp(-1.02*t)*join*(1.-abs(dot(normal,illuminationGradient)));
      vec2 spread = illuminationGradient*tangentScatter;
      // At low exposure the contour holds a shallow dark return. At high
      // exposure the inward path admits light from beyond a thin dark band.
      float contractedReturn = diffuseReturn*(1.-underexposure*exp(-.34*t*t));
      float illuminatedReturn = max(exposedLight,litRim*exp(-1.28*t*t));
      vec2 transmittedPath = mix(normal*transmitted,normal*diffusePath+spread,
        max(0.,contractedReturn-illuminatedReturn));
      transmittedUV = sceneUV + (camera*transmittedPath)*bevel*lens/sceneSize;
      // A pressed face acquires a shallow curvature across its interior.
      vec2 fromCenter = (point-shape.xy-halfSize)/halfSize;
      float dome = smoothstep(.19,.83,length(fromCenter));
      transmittedUV += (sceneUV-centerUV)*(.065*pressure*lens*dome);
      // Bound the inward path by the thickness of this surface. A bevel-only
      // path on a small capsule can otherwise return a stripe from its centre
      // to an entire straight flank. The reference control exposes a travel of
      // 37 design units for a held face 120 units tall; use that ratio globally.
      float travelLimit = (37./120.) * span / bevel;
      float grazingTravel = 4.95 - .21*pressure;
      float backTravel = 5.80 - 3.35*pressure;
      returnLoss = pressure * (1. - min(1.,travelLimit/grazingTravel));
      returnedUV = sceneUV - ray * mix(backTravel,min(backTravel,travelLimit),pressure) * surfaceSlope;
      grazingUV = sceneUV - ray * (grazingTravel*(1.-returnLoss)) * exp(-2.8*t*t)*join;
      spectralSpread = ray * (.12*exp(-14.*t*t)*join*(1.-diffuseReturn));
      vec2 ndc = (point - viewport.xy) / viewport.zw * 2. - 1.;
      gl_Position = vec4(ndc.x, -ndc.y, 0., 1.);
    }`;

  const fragmentSource = `#version 300 es
    precision highp float;
    in vec2 transmittedUV, returnedUV, grazingUV, sceneUV, spectralSpread;
    in float depth, facing, counterFacing, surfaceSlope, flatShare, outerDepth;
    flat in vec4 illumination;
    flat in vec4 medium;
    flat in float exposedLight, returnLoss;
    uniform sampler2D field;
    uniform float pressure, regularFinish, broadLod, localLod, accessible, contrast;
    uniform vec4 pigment;
    out vec4 result;
    const vec3 luma = vec3(.2126,.7152,.0722);
    float brightness(vec3 c) { return dot(c,luma); }
    float chroma(vec3 c) {
      return max(max(c.r,c.g),c.b) - min(min(c.r,c.g),c.b);
    }

    void main() {
      float halfPixel = max(fwidth(depth)*.64,.001);
      float coverage = smoothstep(-halfPixel,halfPixel,depth);
      float key = max(facing,0.);
      float fill = max(counterFacing,0.);
      float spread = .19 + .28*pressure + .25*fill;
      float t = max(depth,0.);
      vec4 room = textureLod(field,sceneUV,broadLod);
      float castAxis = max(-facing,0.);
      float colorEnergy = smoothstep(.081,.134,chroma(illumination.rgb))
        * smoothstep(.39,.67,brightness(illumination.rgb));
      float tightOpacity = mix(.059,.028+.022*colorEnergy,pressure) + .055*contrast;
      float tightStrength = tightOpacity * (1.17-.50*brightness(room.rgb)+.30*room.a)
        * (1.-(.94-.34*colorEnergy)*pressure*castAxis);
      float tight = exp(-.5 * depth*depth/(spread*spread))*tightStrength;
      float shadow = tight;
      if (pressure > .004 && depth < 0.) {
        // A raised face casts an offset penumbra in addition to its tight
        // contact shadow. Pigmented, bright backing carries a stronger cast.
        float distance = -depth*.152/medium.y;
        float reach = outerDepth*.152/medium.y;
        float offset = .113*castAxis;
        float core = (distance-offset)/(.064+.035*castAxis+.009*colorEnergy);
        float flare = (distance-offset)/(.117+.100*castAxis+.047*colorEnergy);
        float penumbra = mix(exp(-.5*core*core),exp(-.5*flare*flare),.17+.16*colorEnergy);
        float gap = mix(smoothstep(0.,.105,distance),.88+.12*smoothstep(0.,.072,distance),colorEnergy);
        float direction = smoothstep(-.21,.91,-facing);
        float fade = smoothstep(0.,.145,reach-distance);
        float wrap = distance/.117;
        float diffuseWrap = .054*colorEnergy*(1.-castAxis)*exp(-.5*wrap*wrap);
        float penumbraOpacity = direction*gap*penumbra*(.084+.181*colorEnergy);
        shadow += (1.-shadow)*pressure*fade*(penumbraOpacity+diffuseWrap);
        // Lost return light scatters over the existing penumbra. Weight the
        // extra occlusion by the same material opacity as the projected shadow.
        float broadCast = flare/(1.+returnLoss);
        shadow += (1.-shadow)*returnLoss*penumbraOpacity*exp(-.5*broadCast*broadCast)*fade;
      }
      vec2 transmittedDx = dFdx(transmittedUV);
      vec2 transmittedDy = dFdy(transmittedUV);
      const vec3 shade = vec3(.032,.028,.036);
      if (coverage == 0.) {
        result = vec4(shade,shadow);
        return;
      }

      vec3 direct = textureGrad(field,transmittedUV,transmittedDx*1.38,transmittedDy*1.38).rgb;
      vec3 returned = textureLod(field,returnedUV,max(1.25,localLod-1.12)).rgb;
      vec3 grazing = textureLod(field,grazingUV,.5).rgb;
      vec3 soft = textureLod(field,transmittedUV,localLod).rgb;
      if (t < .70) {
        grazing.r = textureLod(field,grazingUV + spectralSpread,.5).r;
        grazing.b = textureLod(field,grazingUV - spectralSpread,.5).b;
      }

      // Dense detail and variable color scatter before the rim reflections.
      // The broad sample spreads illumination across the footprint, while
      // the local sample softens a high-contrast boundary in a clear field.
      float detail = .38*illumination.a + .62*room.a;
      float colorVariation = smoothstep(.16,.36,chroma(room.rgb)) * smoothstep(.052,.15,detail);
      float neutral = 1. - smoothstep(.04,.31,chroma(room.rgb));
      float neutralRoom = medium.z;
      float frost = regularFinish * (1.-.91*pressure)
        * max(max(.23*smoothstep(.17,.46,detail),colorVariation),.88*medium.x);
      float localContrast = smoothstep(.01,.19,abs(brightness(soft)-brightness(direct)));
      float neutralEdge = localContrast * neutral * neutralRoom * regularFinish * (1.-.89*pressure);
      float mixSoft = clamp(.075 + .45*frost + 1.02*neutralEdge,0.,1.);
      vec3 transmission = mix(direct,soft,mixSoft);
      if (frost > .006) {
        float scatterLod = max(1.65,localLod-.78);
        vec3 pigmentSource = textureLod(field,transmittedUV,scatterLod).rgb;
        vec3 pigments = mix(room.rgb,pigmentSource,.61);
        vec3 scatter = .69 - .355*brightness(pigments) + .58*pigments;
        transmission = mix(transmission,scatter,.97*frost);
      }

      // Neutral shadows accept broad illumination and bright diffuse surfaces
      // catch a flush of white. A narrow lip preserves the returning scene hue.
      float y = brightness(transmission);
      float environment = brightness(mix(room.rgb,illumination.rgb,.85));
      float incidentExposure = environment * mix(1.,smoothstep(.031,.35,environment),medium.w);
      float floor = min(.50,.19 + .43*incidentExposure);
      float ambient = floor * max(0.,1. - y/.53) * neutralRoom;
      float daylight = (.886 + .027*environment - y) * smoothstep(.40,.66,y);
      transmission += neutral*regularFinish*(ambient + daylight*(.92-.71*pressure));
      // In a well illuminated field the shoulder diffuses light from the
      // interior into a darker rim. A local return is still needed for a glow.
      float returnedEnergy = brightness(returned);
      transmission += (.893+.024*environment-brightness(transmission))*.39*exposedLight;
      float returnLight = smoothstep(.48,.73,returnedEnergy);
      float cavity = smoothstep(.014,.28,returnedEnergy-brightness(transmission));
      float bounce = exposedLight*returnLight*cavity*exp(-.064*t*t);
      vec3 litShoulder = returned + vec3((.891+.022*environment-returnedEnergy)*.86);
      transmission = mix(transmission,litShoulder,bounce);
      float contactPosition = (t-medium.y)/max(.9,medium.y*.57);
      float contactShade = exp(-.5*contactPosition*contactPosition);
      float contactOpacity = .12 + .19*smoothstep(.11,.40,chroma(transmission));
      float absorption = surfaceSlope * (.047*key + .022*fill)
        + pressure*(.046+contactOpacity*key*contactShade);
      float shoulderLight = 0.;
      if (pressure > 0.) {
        // Under colored illumination, a longer path through the sidewall
        // absorbs more light. The shoulders facing the light collect it.
        float incidentColor = pressure*smoothstep(.067,.126,chroma(illumination.rgb));
        float lateral = 1.-facing*facing;
        float shoulderDepth = (t-medium.y)/max(.9,medium.y*.85);
        float shoulder = exp(-.5*shoulderDepth*shoulderDepth);
        absorption += incidentColor*(.060 + .225*lateral*lateral*shoulder);
        shoulderLight = incidentColor*.16*shoulder*pow(abs(facing),4.);
      }
      transmission *= 1.-absorption;
      transmission += (1.-transmission)*shoulderLight*(1.-smoothstep(.05,.26,chroma(transmission)));
      transmission = mix(transmission,illumination.rgb,returnLoss);
      transmission = mix(transmission,room.rgb*.24+.63,accessible);
      y = brightness(transmission);
      transmission = mix(transmission,pigment.rgb*(.45+.55*y),pigment.a*(.16+.18*y));

      float lip = exp(-7.4*t);
      float thinRim = exp(-23.*t);
      float grazingBand = exp(-9.8*t*t);
      float grazingAmount = (.43*lip+.91*grazingBand*pressure)*(1.-.38*pressure);
      float darkGrazing = smoothstep(.20,.61,brightness(direct)-brightness(grazing));
      float meniscus = exp(-.5*pow(t/.074,2.))*darkGrazing;
      grazingAmount = mix(grazingAmount,.87,meniscus*medium.w);
      float spectralContrast = smoothstep(.10,.32,chroma(grazing));
      float coloredLip = spectralContrast*pressure*(1.-accessible);
      float returnBand = exp(-3.8*t*t);
      grazingAmount = max(grazingAmount,.98*coloredLip*returnBand);
      vec3 rimColor = mix(vec3(brightness(grazing)),grazing,1.+.55*coloredLip);
      rimColor *= 1. - .26*coloredLip*(1.-.45*abs(facing));
      transmission = mix(transmission,rimColor,grazingAmount*(1.-accessible)*(1.-.82*frost));
      transmission *= 1. - .13*pressure*key*(1.-spectralContrast)*thinRim;
      float rearShoulder = max(returnedEnergy - brightness(direct) - .022,0.)
        * smoothstep(.43,.87,returnedEnergy) * (1.-.85*medium.w);
      float rimEnergy = brightness(grazing);
      float specular = lip*(.065+.12*pow(key,5.)+.56*pow(fill,2.7))*(.30+rimEnergy);
      float keyResponse = .11+.22*(1.-pressure)+.26*spectralContrast;
      float edgeLight = thinRim*(.105+1.03*pow(fill,2.)+keyResponse*pow(key,6.));
      edgeLight *= .23 + .89*rimEnergy + .29*environment;
      vec3 returnedLight = grazing*grazing*(.53+.47*grazing);
      float focalDepth = (t-.195)*13.1;
      float rimFocus = exp(-focalDepth*focalDepth)*pressure*spectralContrast
        * (.59*key*key + .98*pow(max(-facing,0.),2.2));
      vec3 reflection = vec3(1.,.99,.97)*(specular+edgeLight+.21*contrast*lip)
        + returnedLight * lip*.56
        + mix(vec3(1.),grazing,.18) * rimFocus
        + returned * rearShoulder*surfaceSlope*(.51+1.29*flatShare+.61*fill)*(1.-.60*pressure);
      if (coloredLip > 0.) {
        float facingSquared = facing*facing;
        reflection *= 1.-coloredLip*returnBand*(1.-facingSquared)*.79;
        float focalLine = exp(-pow((t - (.16 + .22*fill))/.12,2.));
        reflection += vec3(.93,.99,.96)*coloredLip*facingSquared*focalLine*.65;
      }
      vec3 surface = transmission + (1.-transmission)*reflection;
      float alpha = coverage + (1.-coverage)*shadow;
      result = vec4(mix(shade,surface,coverage/alpha),alpha);
    }`;

  const screenVertex = `#version 300 es
    out vec2 uv;
    void main() {
      uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      gl_Position=vec4(uv*2.-1.,0.,1.);
    }`;
  // Alpha stores the local density of scene variation so the material can
  // distinguish continuous color from an area with detail at several scales.
  const fieldFragment = `#version 300 es
    precision highp float;
    uniform sampler2D source;
    in vec2 uv;
    out vec4 pixel;
    void main() {
      vec3 c=textureLod(source,uv,0.).rgb;
      const vec3 luma = vec3(.2126,.7152,.0722);
      vec3 fine=abs(c-textureLod(source,uv,2.7).rgb);
      vec3 broad=c-textureLod(source,uv,5.5).rgb;
      vec3 chromatic=abs(broad - dot(broad,luma));
      float colorShift=smoothstep(.012,.092,max(max(chromatic.r,chromatic.g),chromatic.b));
      float local=smoothstep(.021,.17,max(max(fine.r,fine.g),fine.b));
      float large=smoothstep(.048,.26,abs(dot(broad,luma)));
      pixel=vec4(c,max(colorShift,.37*max(local,large)));
    }`;
  function program(gl, vertex, fragment) {
    const shaders = [];
    const linked = gl.createProgram();
    try {
      for (const [type, text] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ]) {
        const shader = gl.createShader(type);
        shaders.push(shader);
        gl.shaderSource(shader, text);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(linked, shader);
      }
      gl.linkProgram(linked);
      if (!gl.getProgramParameter(linked, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(linked));
      return linked;
    } catch (error) {
      gl.deleteProgram(linked);
      throw error;
    } finally {
      for (const shader of shaders) gl.deleteShader(shader);
    }
  }

  function rimMesh() {
    const rings = [
      -10000, -14, -12, -10, -8.5, -7, -5.5, -4, -3, -2, -1.4, -1, -0.65, -0.35, -0.15, -0.045, 0, 0.035,
      ...Array.from({ length: 33 }, (_, index) => 0.07 * (index + 1)),
      2.45, 2.6, 2.78, 3.0, 3.28, 3.62, 4.03, 4.5, 5.2, 6.1, 7, 10000,
    ];
    const corners = [
      [1, 1],
      [-1, 1],
      [-1, -1],
      [1, -1],
    ];
    const vertices = [],
      indices = [];
    const segments = 32;
    const stride = 4 * (segments + 1);
    for (let row = 0; row < rings.length; row++) {
      for (let corner = 0; corner < 4; corner++) {
        for (let step = 0; step <= segments; step++) {
          const angle = ((corner + step / segments) * Math.PI) / 2;
          vertices.push(
            ...corners[corner],
            Math.cos(angle),
            Math.sin(angle),
            rings[row],
          );
        }
      }
      if (row > 0) {
        for (let col = 0; col < stride; col++) {
          const a = (row - 1) * stride + col,
            b = (row - 1) * stride + ((col + 1) % stride);
          indices.push(a, b, a + stride, b, b + stride, a + stride);
        }
      }
    }
    return {
      vertices: new Float32Array(vertices),
      indices: new Uint16Array(indices),
    };
  }


  function texture(gl) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }
  function pigment(color) {
    if (!color) return [0, 0, 0, 0];
    let hex = color.slice(1);
    if (hex.length <= 4) hex = Array.from(hex, (c) => c + c).join("");
    return [0, 2, 4, 6].map((i) =>
      i >= hex.length ? 1 : parseInt(hex.slice(i, i + 2), 16) / 255,
    );
  }


  window.GlassOptics = Object.freeze({ vertexSource, fragmentSource, screenVertex, fieldFragment, program, rimMesh, texture, pigment });
})();
