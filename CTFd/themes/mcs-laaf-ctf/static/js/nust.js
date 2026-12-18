(function () {
  var RED = "#f22d3d";
  var BLUE = "#8ec8ff";

  function svgEl(name) {
    return document.createElementNS("http://www.w3.org/2000/svg", name);
  }

  function chart(host, seriesList) {
    if (host.dataset.nustGraph === "1" && !host.querySelector("canvas")) return;
    host.dataset.nustGraph = "1";
    host.querySelectorAll("canvas, .spinner, .fa-circle-notch, div").forEach(function (node) {
      if (node.classList && node.classList.contains("nust-graph-wrap")) return;
      node.remove();
    });
    var wrap = host.querySelector(".nust-graph-wrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "nust-graph-wrap";
      host.appendChild(wrap);
    }
    var w = 960;
    var h = 300;
    var pad = 42;
    var svg = svgEl("svg");
    svg.setAttribute("class", "nust-graph");
    svg.setAttribute("viewBox", "0 0 " + w + " " + h);
    var times = [];
    var maxY = 1;
    seriesList.forEach(function (series) {
      series.points.forEach(function (point) {
        times.push(point.t);
        if (point.y > maxY) maxY = point.y;
      });
    });
    if (!times.length) {
      wrap.textContent = "";
      wrap.appendChild(svg);
      return;
    }
    var minT = Math.min.apply(null, times);
    var maxT = Math.max.apply(null, times);
    if (minT === maxT) maxT = minT + 1;
    function x(t) { return pad + ((t - minT) / (maxT - minT)) * (w - pad * 2); }
    function y(v) { return h - pad - (v / maxY) * (h - pad * 2); }
    var grid = svgEl("path");
    grid.setAttribute("d", "M" + pad + " " + pad + " V" + (h - pad) + " H" + (w - pad));
    grid.setAttribute("fill", "none");
    grid.setAttribute("stroke", "rgba(142,200,255,0.35)");
    svg.appendChild(grid);
    seriesList.forEach(function (series, index) {
      if (!series.points.length) return;
      var color = index % 2 === 0 ? RED : BLUE;
      var line = series.points.map(function (point, i) {
        return (i ? "L" : "M") + x(point.t) + " " + y(point.y);
      }).join(" ");
      var area = svgEl("path");
      area.setAttribute("d", line + " L" + x(series.points[series.points.length - 1].t) + " " + (h - pad) + " L" + x(series.points[0].t) + " " + (h - pad) + " Z");
      area.setAttribute("fill", index % 2 === 0 ? "rgba(242,45,61,0.16)" : "rgba(142,200,255,0.16)");
      svg.appendChild(area);
      var stroke = svgEl("path");
      stroke.setAttribute("d", line);
      stroke.setAttribute("fill", "none");
      stroke.setAttribute("stroke", color);
      stroke.setAttribute("stroke-width", "3");
      svg.appendChild(stroke);
    });
    wrap.textContent = "";
    wrap.appendChild(svg);
  }

  function fromTable(root) {
    var table = Array.prototype.find.call(root.querySelectorAll("table"), function (item) {
      var head = item.querySelector("thead");
      return head && /challenge/i.test(head.textContent) && /value/i.test(head.textContent);
    });
    if (!table) return [];
    var sum = 0;
    var points = [{ t: Date.now() - 60000, y: 0 }];
    Array.prototype.forEach.call(table.querySelectorAll("tbody tr"), function (row) {
      var cells = Array.prototype.map.call(row.children, function (cell) { return cell.textContent.trim(); });
      var value = Number(cells[2]);
      var time = Date.parse(cells[3]);
      if (!Number.isFinite(value) || !Number.isFinite(time)) return;
      sum += value;
      points.push({ t: time, y: sum });
    });
    return points.length > 1 ? [{ name: "Score", points: points }] : [];
  }

  function drawLocal() {
    document.querySelectorAll('[x-data="UserGraphs"] #score-graph, [x-data="TeamGraphs"] #score-graph').forEach(function (host) {
      if (host.dataset.nustGraph === "1" && !host.querySelector("canvas")) return;
    host.dataset.nustGraph = "1";
      chart(host, fromTable(document));
    });
  }

  function drawBoard() {
    var host = document.querySelector("#scoreboard") && document.querySelector("#score-graph");
    if (!host || (host.dataset.nustGraph === "1" && !host.querySelector("canvas"))) return;
    fetch("/api/v1/scoreboard/top/10", { credentials: "same-origin" })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (payload) {
        if (!payload || !payload.data) return;
        var series = Object.keys(payload.data).map(function (key) {
          var team = payload.data[key];
          var sum = 0;
          var points = (team.solves || []).map(function (solve) {
            sum += Number(solve.value) || 0;
            return { t: Date.parse(solve.date), y: sum };
          }).filter(function (point) { return Number.isFinite(point.t); });
          if (points.length) points.unshift({ t: points[0].t - 60000, y: 0 });
          return { name: team.name, points: points };
        }).filter(function (series) { return series.points.length; });
        chart(host, series);
      })
      .catch(function () {});
  }

  function fitPodiumNames() {
    document.querySelectorAll("#scoreboard .nust-podium-slot strong, #scoreboard .nust-podium-slot em").forEach(function (node) {
      if (node.clientWidth < 8 || node.clientHeight < 8) return;
      node.style.letterSpacing = "0";
      node.style.lineHeight = "1";
      node.style.whiteSpace = "nowrap";
      var size = parseFloat(getComputedStyle(node).fontSize) || 14;
      node.style.fontSize = size + "px";
      var guard = 0;
      while ((node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1) && size > 8 && guard < 40) {
        size -= 0.5;
        node.style.fontSize = size + "px";
        guard += 1;
      }
    });
  }

  function fillDirectory() {
    var sheet = document.querySelector(".nust-sheet[data-directory]");
    if (!sheet) return;
    var kind = sheet.getAttribute("data-directory");
    fetch("/api/v1/scoreboard", { credentials: "same-origin" })
      .then(function (response) { return response.ok ? response.json() : null; })
      .then(function (body) {
        if (!body || !body.data) return;
        var map = {};
        var rows = body.data;
        var useMembers = kind === "users" && rows.some(function (row) { return row.members && row.members.length; });
        if (useMembers) {
          var people = [];
          rows.forEach(function (row) {
            (row.members || []).forEach(function (member) {
              people.push({ id: member.id, score: Number(member.score) || 0 });
            });
          });
          people.sort(function (a, b) { return b.score - a.score || a.id - b.id; });
          people.forEach(function (person, index) {
            map[person.id] = { pos: index + 1, score: person.score };
          });
        } else {
          rows.forEach(function (row) {
            map[row.account_id] = { pos: row.pos, score: row.score };
          });
        }
        var items = Array.prototype.slice.call(sheet.querySelectorAll(".nust-directory[data-id]"));
        items.forEach(function (row) {
          var hit = map[row.getAttribute("data-id")];
          row.dataset.score = String(hit ? Number(hit.score) || 0 : 0);
        });
        items.sort(function (a, b) {
          return Number(b.dataset.score) - Number(a.dataset.score);
        });
        var head = sheet.querySelector(".nust-directory-head");
        var after = head;
        items.forEach(function (row, index) {
          var rank = row.querySelector(".nust-rank");
          var points = row.querySelector(".nust-points");
          if (rank) rank.textContent = index + 1;
          if (points) points.textContent = row.dataset.score;
          if (after && after.parentNode) {
            after.parentNode.insertBefore(row, after.nextSibling);
            after = row;
          }
        });
      })
      .catch(function () {});
  }

  function limitStandings() {
    var select = document.getElementById("nust-limit");
    if (!select) return;
    var count = Number(select.value);
    var shown = 0;
    document.querySelectorAll("#scoreboard .nust-standing").forEach(function (row) {
      shown += 1;
      row.hidden = count > 0 && shown > count;
    });
  }

  function publishTeams(teams) {
    window.__nustTeams = teams;
    if (window.Alpine && Alpine.store("nust")) Alpine.store("nust").teams = teams;
  }

  function loadTeamMeta() {
    if (!document.getElementById("scoreboard")) return;
    var teams = {};
    var regions = window.Intl && Intl.DisplayNames ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
    function take(page) {
      fetch("/api/v1/teams?page=" + page, { credentials: "same-origin" })
        .then(function (response) { return response.json(); })
        .then(function (body) {
          (body.data || []).forEach(function (team) {
            var country = team.country || "";
            var label = country;
            if (country && regions) {
              try { label = regions.of(country) || country; } catch (error) { label = country; }
            }
            teams[team.id] = {
              affiliation: team.affiliation || "—",
              country: label || "—"
            };
          });
          var next = body.meta && body.meta.pagination && body.meta.pagination.next;
          if (next) take(page + 1);
          else publishTeams(teams);
        })
        .catch(function () {});
    }
    take(1);
  }

  document.addEventListener("alpine:init", function () {
    Alpine.store("nust", { teams: window.__nustTeams || {} });
  });

  document.addEventListener("DOMContentLoaded", function () {
    drawLocal();
    var limit = document.getElementById("nust-limit");
    if (limit) limit.addEventListener("change", limitStandings);
    loadTeamMeta();
    fillDirectory();
    var main = document.querySelector("main");
    if (!main) return;
    new MutationObserver(function () {
      drawLocal();
      limitStandings();
      fitPodiumNames();
    }).observe(main, { childList: true, subtree: true });
    limitStandings();
    fitPodiumNames();
    setTimeout(fitPodiumNames, 400);
    window.addEventListener("resize", fitPodiumNames);
  });
})();
